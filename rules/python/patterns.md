# Python Patterns

## Project Structure
```
project/
├── src/package_name/{__init__,main,models,services,utils}.py
├── tests/{conftest.py,test_*.py}
├── pyproject.toml
└── README.md
```

## Verify What You Test
Check `module.__file__` points at the copy you edited before citing a green run — editable installs and sibling worktrees shadow your tree; scope with `PYTHONPATH=src`.

## Design Patterns

### Strategy Pattern
Use when you have multiple algorithms for the same task — define a Protocol
with one method, implement it per variant, inject the variant.

### Factory Pattern
Use for object creation with complex setup — a function that maps config to
a concrete constructor.

### Observer Pattern
Use `asyncio` events for event-driven architectures (see `asyncio.Event`).

## Error Handling Pattern
```python
from dataclasses import dataclass

@dataclass
class Result[T]:
    value: T | None = None
    error: str | None = None

    @property
    def is_ok(self) -> bool:
        return self.error is None

    def unwrap(self) -> T:
        if self.error:
            raise ValueError(self.error)
        return self.value
```

## Configuration Pattern
Use pydantic for type-safe config:
```python
from pydantic_settings import BaseSettings

class Settings(BaseSettings):
    database_url: str
    debug: bool = False
    api_key: str

    model_config = SettingsConfigDict(env_prefix="APP_")
```

## Async Patterns
```python
# Parallel I/O with asyncio.gather
async def fetch_all(urls: list[str]) -> list[Response]:
    async with aiohttp.ClientSession() as session:
        tasks = [session.get(url) for url in urls]
        return await asyncio.gather(*tasks)
```

## Logging
- Use `structlog` or `logging` with structured output.
- Log levels: DEBUG for dev, INFO for operations, WARNING for recoverable issues, ERROR for failures.
- Never log secrets or PII.
- Correlation IDs for request tracing.
