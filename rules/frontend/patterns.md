# Frontend Patterns

## Project Structure
Follow the framework's default layout; keep feature code under
`src/features/`, shared primitives under `src/components/ui/`.

## Component Design
- Keep components small and focused (< 200 lines).
- Extract complex logic into custom hooks.
- Use composition over prop drilling.
- Prefer controlled components.

### Custom Hook Pattern
```typescript
function useDebounce<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}
```

### Compound Component Pattern
Use for grouped primitives (e.g. `<Accordion><Accordion.Item/></Accordion>`).

## State Management
- **Local state** (`useState`): UI state within a component
- **Shared state** (`useContext` / `zustand`): cross-component state
- **Server state** (`@tanstack/react-query`): API data with caching
- **URL state**: filters, pagination, selected items

## API Call Pattern
Wrap server calls in a react-query hook (key = resource + id, staleTime,
retry count) — never call fetch directly from a component.

## Error Handling
- Error boundaries for component trees; toast notifications for users.
- Never show raw error messages to users.

## Styling Guidelines
- Tailwind: utility-first, responsive-first; CSS custom properties for tokens.
- Mobile-first responsive design; consistent spacing scale (4px grid).
- Dark mode support from the start if needed.

## Performance Checklist
- [ ] Images lazy-loaded; routes and heavy components code-split
- [ ] No unnecessary re-renders; bundle size monitored
