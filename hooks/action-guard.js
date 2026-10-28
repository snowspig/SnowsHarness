/**
 * Action Guard Hook
 *
 * PreToolUse hook that warns on risky operations before execution.
 * Inspired by OpenHands-style safety guardrails.
 *
 * Checks:
 * - Destructive shell commands (rm -rf, taskkill /F, docker rm, etc.)
 * - Sensitive file operations (.env, credentials, keys)
 * - Risky git operations (push --force, reset --hard)
 * - External network requests to unknown hosts
 *
 * This hook does NOT block operations — it only warns.
 *
 * Matching rules:
 * - Dangerous commands use anchored regexes (word boundaries), not
 *   substrings, so "grep 'reset --hard'" never trips a git warning.
 * - Sensitive-file patterns match the FILENAME SHAPE (basename), so
 *   tokenizer.py does not look like a credential token.
 * - curl/wget URLs are extracted for real (flags skipped), not taken
 *   as "the first token after the command".
 */

const fs = require("fs");
const path = require("path");

// Policy configuration — could be moved to a separate policies.json file
const POLICY = {
  // Destructive commands, anchored with word boundaries.
  dangerous_command_res: [
    /\brm\s+-[a-z]*r[a-z]*f\b/i, // rm -rf
    /\brm\s+-[a-z]*f[a-z]*r\b/i, // rm -fr
    /\brm\s+-r\b/i, // recursive without -f is still risky
    /\bdel\s+\/[sq]\b/i,
    /\btaskkill\s+\/f\b/i,
    /\bdocker\s+(rm|rmi)\b/i,
    /\bdocker\s+container\s+rm\b/i,
    /\bdocker(-compose|\s+compose)\s+down\s+-v\b/i,
    /\bgit\s+clean\s+-[a-z]*f/i,
  ],
  // Risky git operations, anchored.
  risky_git_res: [
    /\bgit\s+push\s+(--force\b|-f\b|--force-with-lease\b)/i,
    /\bgit\s+reset\s+--hard\b/i,
    /\bgit\s+rebase\b/i,
  ],
  // Sensitive files: pattern must match the FILENAME SHAPE (stem or
  // extension), not appear anywhere in the path.
  sensitive_file_res: [
    /^\.env(\..+)?$/i,
    /\.(pem|key|p12|pfx|token|secret|credentials?)$/i,
    /^id_(rsa|ed25519|ecdsa)/i,
    /^(credentials?|secrets?|tokens?|password|api_?key)(\.|$)/i,
  ],
  // Allowlisted domains — warnings shown for non-allowlisted
  allowed_domains: [
    "github.com",
    "pypi.org",
    "npmjs.com",
    "files.pythonhosted.org",
    "registry.npmjs.org",
    "anthropic.com",
    "ppchat.vip",
    "localhost",
    "127.0.0.1",
    "0.0.0.0",
  ],
};

// Extract real URLs: anything with a scheme, plus bare curl/wget targets
// after skipping flags.
function extractUrls(command) {
  const urls = [];
  const schemeRe = /https?:\/\/[^\s'"`]+/g;
  let m;
  while ((m = schemeRe.exec(command)) !== null) urls.push(m[0]);
  const bare = command.match(
    /\b(?:curl|wget)\s+(?:-{1,2}[\w-]+\s+)*["']?([a-z0-9][\w.-]*\.[a-z]{2,}(?::\d+)?(?:\/[^\s'"`]*)?)["']?/i,
  );
  if (bare) urls.push(bare[1]);
  return urls;
}

function extractDomain(url) {
  try {
    let cleaned = url;
    if (!cleaned.match(/^https?:\/\//i)) cleaned = "https://" + cleaned;
    return new URL(cleaned).hostname;
  } catch {
    return null;
  }
}

// Filename-shape sensitive check — warns regardless of content size,
// because a file NAMED .env or id_rsa is inherently sensitive.
function hasSensitiveFilename(filePath) {
  const basename = path.basename(filePath);
  return POLICY.sensitive_file_res.some((re) => re.test(basename));
}

// Directory-location check (/.claude/, credentials/, secrets/) — only
// substantial content is worth warning about; templates are fine.
function inSensitiveDirectory(filePath, content) {
  const normalizedPath = filePath.toLowerCase().replace(/\\/g, "/");
  const looksLikeData =
    content &&
    content.length > 50 &&
    !content.includes("YOUR_") &&
    !content.includes("example");
  if (!looksLikeData) return false;
  return (
    normalizedPath.includes("/.claude/") ||
    normalizedPath.includes("credentials") ||
    normalizedPath.includes("secrets")
  );
}

function checkBashCommand(command) {
  const warnings = [];
  const trimmed = command.trim();

  for (const re of POLICY.dangerous_command_res) {
    if (re.test(trimmed)) {
      warnings.push({
        type: "dangerous_command",
        message: `Destructive command detected: ${re.source}`,
        risk: "HIGH",
      });
      break;
    }
  }

  for (const url of extractUrls(trimmed)) {
    const domain = extractDomain(url);
    if (!domain) continue; // unparseable — don't guess
    const isAllowed = POLICY.allowed_domains.some(
      (allowed) => domain === allowed || domain.endsWith(`.${allowed}`),
    );
    if (!isAllowed) {
      warnings.push({
        type: "unknown_host",
        message: `Network request to unknown domain: ${domain}`,
        risk: "MEDIUM",
        domain,
      });
    }
  }

  return warnings;
}

function checkGitOperation(command) {
  const warnings = [];
  for (const re of POLICY.risky_git_res) {
    if (re.test(command.trim())) {
      warnings.push({
        type: "risky_git",
        message: `Risky git operation: ${re.source}`,
        risk: "HIGH",
      });
      break;
    }
  }
  return warnings;
}

function checkWriteOperation(filePath, content) {
  if (hasSensitiveFilename(filePath)) {
    return [
      {
        type: "sensitive_file",
        message: `Writing to sensitive file: ${path.basename(filePath)}`,
        reason: "filename matches credential/secret shape",
        risk: "HIGH",
      },
    ];
  }
  if (inSensitiveDirectory(filePath, content)) {
    return [
      {
        type: "sensitive_file",
        message: `Writing to sensitive file: ${path.basename(filePath)}`,
        reason: "in sensitive directory location",
        risk: "HIGH",
      },
    ];
  }
  return [];
}

function checkFileOrganization(toolInput) {
  if (!["Write", "Edit", "Bash"].includes(toolInput.tool_name)) return;

  let filePath = "";
  if (toolInput.tool_name === "Write" || toolInput.tool_name === "Edit") {
    filePath = toolInput.tool_input?.file_path || "";
  } else if (toolInput.tool_name === "Bash") {
    const cmd = toolInput.tool_input?.command || "";
    const createMatch = cmd.match(
      /(?:touch|echo\s.*>|New-Item)\s+["']?(\S+)["']?/,
    );
    if (createMatch) filePath = createMatch[1];
  }

  if (!filePath) return;

  const basename = path.basename(filePath);
  const dirname = path.dirname(filePath);

  const isRootLevel =
    dirname === "." || dirname === process.cwd() || filePath === basename;
  if (!isRootLevel) return;

  const suspiciousPatterns = [
    /^(plan|IMPLEMENT|TODO|NOTES|scratch|temp|tmp)\.md$/i,
    /^(debug|test_tmp|scratch|temp|tmp).*\.(py|js|ts|ps1|sh)$/i,
    /^.*\.ps1$/i,
  ];

  for (const p of suspiciousPatterns) {
    if (p.test(basename)) {
      console.error(`[FILE ORG] Creating "${basename}" in project root.`);
      console.error("Consider: docs/ for plans, tmp/ for temp scripts.");
      console.error("See file-organization.md rule for details.");
      return;
    }
  }
}

function main() {
  let input = "";
  try {
    input = fs.readFileSync(0, "utf8");
  } catch {
    return;
  }

  let toolInput;
  try {
    toolInput = JSON.parse(input);
  } catch {
    return;
  }

  const toolName = toolInput.tool_name;
  const warnings = [];

  if (toolName === "Bash") {
    const command = toolInput.tool_input?.command || "";
    warnings.push(...checkBashCommand(command));
    if (command.trim().startsWith("git ")) {
      warnings.push(...checkGitOperation(command));
    }
  } else if (toolName === "Write") {
    warnings.push(
      ...checkWriteOperation(
        toolInput.tool_input?.file_path || "",
        toolInput.tool_input?.content || "",
      ),
    );
  } else if (toolName === "Edit") {
    warnings.push(
      ...checkWriteOperation(
        toolInput.tool_input?.file_path || "",
        toolInput.tool_input?.new_string || "",
      ),
    );
  }

  checkFileOrganization(toolInput);

  if (warnings.length > 0) {
    console.error("\n=== ACTION GUARD WARNING ===");
    for (const warning of warnings) {
      console.error(`\n[${warning.risk} RISK] ${warning.type.toUpperCase()}`);
      console.error(`  ${warning.message}`);
      if (warning.reason) console.error(`  Reason: ${warning.reason}`);
      if (warning.domain) {
        console.error(`  Domain: ${warning.domain}`);
        console.error("  Add to policies.allowed_domains if this is safe");
      }
    }
    console.error("\nIf this is intentional, you may proceed.");
    console.error("===========================\n");
  }
}

main();
