import { cli } from "../../bin/verify-lib.mjs";
cli(import.meta.dirname, process.argv[2] ?? process.cwd());
