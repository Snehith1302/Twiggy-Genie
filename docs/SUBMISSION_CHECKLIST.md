# Twiggy Genie — Final Challenge Submission Checklist

Use this checklist before publishing your repository and submitting the challenge form. **Do not submit until every live URL and secret check is verified.**

## Placeholders (Fill In After Deploying)
- **Live App URL**: `https://<YOUR-DEPLOYED-DOMAIN>`
- **Remote MCP Endpoint**: `https://<YOUR-DEPLOYED-DOMAIN>/mcp`
- **Public GitHub Repository URL**: `https://github.com/<YOUR-USERNAME>/<YOUR-REPO>`
- **Demo Video URL (optional)**: `https://<YOUR-DEMO-VIDEO-URL>`

---

## Three-Line Project Description (≤ 600 characters)
*(Verified length: 347 characters)*

Twiggy Genie lets anyone order food safely from any AI assistant over remote Streamable HTTP MCP.
It pairs a Gemini streaming chat web app with a deterministic commerce backend enforcing allergies, diets, prompt-injection fencing, and two-step order confirmation.
External clients like Cursor and Claude Desktop connect via per-user Bearer tokens.

---

## 1. Public GitHub Repository Checklist
- [ ] Repository visibility is set to **Public**.
- [ ] All original dataset files remain unmodified in `data/twiggy_genie_v1/` (`restaurants.json`, `dishes.json`, `intents.json`, `README.md`).
- [ ] `render.yaml`, `.env.example`, `package.json`, `server/`, `src/`, `shared/`, and `docs/` are committed.
- [ ] `node_modules/`, `dist/`, `.env*` (except `.env.example`), and `data/*.sqlite*` are **not** committed.
- [ ] Clean install works: `npm install && npm run lint && npm run build && npm run test:phase6`.

## 2. README Completeness Checklist
- [x] Project overview and challenge context (`India AI Open, Round 2`).
- [x] Key features and safety engine summary.
- [x] Architecture diagram (React/Vite, Express, SSE Orchestrator, Remote MCP, SQLite).
- [x] Quick-start setup, build, and production start commands.
- [x] Links to `docs/TESTING.md`, `docs/DEPLOYMENT.md`, `docs/MCP_CONNECT.md`, and `docs/GEMINI_INTEGRATION.md`.
- [x] Honest test and evaluation results table (deterministic vs. live Gemini status).
- [x] Honest AI usage disclosure / log.
- [ ] Update `README.md` with the final **Live App URL** and **GitHub Repo URL** once deployed.

## 3. Secret Scanning Checklist
- [ ] Run `git status` and `git diff --cached` before pushing to confirm zero `.env` or `.sqlite` files are staged.
- [ ] Confirm no `GEMINI_API_KEY` values (`AIza...`), raw `twg_...` Bearer tokens, or session logs appear in git history, screenshots, or documentation.
- [ ] Confirm `docs/eval-results-*.json` contain no raw Bearer tokens or credentials.
- [ ] Verify GitHub Secret Scanning / Push Protection is enabled on the repository.
- [ ] Rotate/revoke any temporary Bearer tokens minted during manual testing from **MCP Connect**.

## 4. AI Usage Disclosure (Copy-Ready for Submission Form)
> This project was built collaboratively with an AI coding assistant for architecture planning, TypeScript/React/Express implementation, SQLite seeding, Streamable HTTP MCP integration, Gemini Interactions API orchestration, automated testing, and documentation. All code, safety invariants, dataset fidelity (`twiggy_genie_v1`), builds, and test suites were verified directly against the compiler and runtime. No synthetic or mock results are reported as live LLM evaluations; the Phase 6 live Gemini test run honestly recorded upstream quota exhaustion (`429 RESOURCE_EXHAUSTED`) and error handling rather than fabricating passes.
