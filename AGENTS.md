# Repository Guidelines

## Project Structure

- The CQG website uses the Next.js App Router. Put routes and route handlers in `app/`, reusable UI in `components/`, and shared logic and Supabase clients in `lib/`. Static assets live in `public/`, SQL migrations in `supabase/migrations/`, and development utilities in `scripts/`.
- PokerBots is a standalone Python application. Within `pokerbots/`, `server/` contains the FastAPI tournament service, `pokerbots/` contains the engine and bot SDK, and `web/` contains the plain JavaScript dashboards. Tournament schedules live in `schedules/` and tests in `tests/`.

## Build, Test, and Development

- Run `npm ci` from the root to install locked dependencies. Use `.env.example` to configure `.env.local` for the integrations you need.
- Use `npm run dev` for the Next.js development server, `npm run lint` for ESLint, and `npm run build` to verify the production build. `npm start` serves that build locally.
- From `pokerbots/`, run `./dev.sh` to start the local tournament server. Run `.venv/bin/python demo.py` in another terminal to seed sample teams and start play.

## Coding Style and Naming

Use two spaces in TypeScript and JSX and four spaces in Python. Follow nearby code for JavaScript and CSS. Use PascalCase for React components, snake_case for Python functions and modules, and Next.js conventions such as `page.tsx` and `route.ts` for route files. Use the existing `@/` import alias for shared website code.

## Testing

Run `npm run check:mtm` or `npm run check:dd` for changes to the corresponding game. For PokerBots, run `.venv/bin/pytest` from `pokerbots/`. Place regression tests in `pokerbots/tests/` using `test_*.py` files and `test_*` functions.

## Commits and Pull Requests

Use a short, descriptive commit subject. Recent examples include “Add Columbia Quant Fair RSVP.” In pull requests, summarize the behavior change and checks run, link the related issue if available, and include screenshots for visible UI changes. Flag any Supabase migration or configuration steps reviewers need.
