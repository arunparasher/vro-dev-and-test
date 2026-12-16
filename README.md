# vro-dev-and-test

End-to-end local development, simulation, MCP integration, and Web Workbench UI for **VMware Cloud Foundation (VCF) Automation** and **VCF Operations Orchestrator / vRO**.

Develop and unit-test vRO ES5.1 workflows/actions, ABX (Node.js & Python) actions, Event Broker subscriptions, Cloud Template (Blueprint) YAML, and `.package` bundles locally—and bridge seamlessly to live VCF Automation & Orchestrator environments via MCP.

---

## Architecture

```mermaid
flowchart LR
    UI["Local Web Workbench UI (npm run ui)"] --> Engines
    MCP["vro-dev-and-test MCP Server (npm run mcp)"] --> Engines
    MCP --> Bridge["MCP Client Bridge (src/mcp/bridge.js)"]
    UI --> Bridge

    subgraph Engines["Local Simulators & Validators"]
      VRO["vRO Rhino Runtime (src/runtime/)"]
      SDK["AST ES5 + modernvroapi.in Validator (src/validator/)"]
      ABX["ABX Runner: Node.js & Python (src/vcfa/abx-runner.js)"]
      EB["Event Broker Simulator (src/vcfa/event-broker.js)"]
      BP["Blueprint YAML Validator (src/vcfa/blueprint-validator.js)"]
      PKG[".package Pack / Unpack / Inspect (src/package/vro-package.js)"]
      MOCK["VCFA + vRO Mock HTTP Gateway (src/mocks/)"]
    end

    Bridge --> OrchMCP["vcf-orchestrator-mcp (Live vRO 9.x)"]
    Bridge --> VcfaMCP["vcf-automation-mcp (Live VCFA 9.x)"]
    Bridge --> ModernAPI["modernvroapi.in (/api/mcp & /api/v1)"]
```

---

## Project Structure

```text
vro-dev-and-test/
├── examples/mcp-configs/
│   └── mcp-servers.example.json      # Example config wiring local + live VCFA/vRO MCPs
├── scripts/
│   └── validate-es5.js               # AST ES5.1 + optional --sdk validation CLI
├── src/
│   ├── abx/                          # Sample Node.js and Python ABX actions
│   ├── actions/                      # vRO Action modules (System.getModule)
│   ├── blueprints/                   # Sample VCFA Cloud Template YAML files
│   ├── learn/
│   │   ├── explainer.js              # Offline AST/YAML plain-English code explainer
│   │   └── lessons.js                # 7 interactive vRO & VCFA lessons with auto-checker
│   ├── mcp/
│   │   ├── bridge.js                 # Client bridge for stdio & HTTP external MCPs
│   │   └── server.js                 # Local MCP server (+ Antigravity MCP App resource)
│   ├── mocks/
│   │   ├── mock-rest-host.js         # In-memory REST:RESTHost/Request/Response mock
│   │   ├── mock-http-server.js       # Standalone HTTP mock server (port 9669)
│   │   └── vcfa-routes.js            # Simulated VCFA 9 & /vco/api gateway routes
│   ├── package/
│   │   └── vro-package.js            # .package inspector, unpacker, and builder
│   ├── runtime/
│   │   ├── vro-context.js            # Simulated System, Server, Properties, LockingSystem
│   │   └── runner.js                 # runScriptCode(), runScriptFile(), runAction()
│   ├── subscriptions/                # Sample Event Broker subscription specs
│   ├── ui/
│   │   ├── server.js                 # Local Web Workbench API + static host (port 4173)
│   │   └── public/                   # Browser Workbench IDE (index.html, styles.css, app.js)
│   ├── validator/
│   │   ├── es5-validator.js          # acorn ES5.1 AST + acorn-walk SDK checker
│   │   └── modernvroapi-client.js    # Disk-cached modernvroapi.in /api/v1 client
│   ├── vcfa/
│   │   ├── abx-runner.js             # Node.js & Python ABX action harness
│   │   ├── blueprint-validator.js    # Cloud Template YAML validator & input resolver
│   │   └── event-broker.js           # Topic presets, criteria evaluator, dispatch simulator
│   └── workflows/                    # Sample vRO Scriptable Task workflows
└── tests/                            # Automated unit & integration tests
```

---

## Quick Start

Requires **Node.js >= 18** (and **Python 3** if running Python ABX actions).

```bash
npm install

# Run ES5.1 syntax validation and the full test suite
npm run check

# Run AST ES5 + modernvroapi.in SDK method checks across src/actions & src/workflows
npm run validate:sdk

# Launch the interactive Web Workbench UI (http://127.0.0.1:4173)
npm run ui

# One-click detached browser launch (auto-stops when browser tab closes)
npm run ui:open

# Install Antigravity Sidebar/Side-Pane MCP App plugin (~/.gemini/config/plugins/vro-workbench)
npm run install:plugin

# Install macOS Spotlight/Finder launcher (~/Applications/vRO Workbench.app)
npm run install:mac-app

# Start the standalone VCFA + vRO Mock HTTP Server (http://127.0.0.1:9669)
npm run mock-server

# Start the vro-dev-and-test MCP server over stdio
npm run mcp
```

---

## MCP Integration Guide

1. **Expose `vro-dev-and-test` to AI clients** (Antigravity, Claude Code, Cursor, VS Code):
   Register `node /path/to/vro-dev-and-test/src/mcp/server.js` as an MCP server (see `examples/mcp-configs/mcp-servers.example.json`).
   Exposed tools include `vro_local_validate`, `vro_local_run_workflow`, `vro_local_run_action`, `vro_sdk_lookup`, `abx_local_run`, `event_broker_simulate`, `blueprint_validate`, `package_inspect`, `package_unpack`, `package_pack`, `mcp_bridge_list`, and `mcp_bridge_call`.
2. **Connect external MCP servers (`vcf-orchestrator-mcp`, `vcf-automation-mcp`, `modernvroapi`)**:
   Copy `examples/mcp-configs/mcp-servers.example.json` to `mcp-servers.json` at the repo root and configure your lab host/org settings (`VCFA_SERVICES` recommended for `vcf-automation-mcp`). Note that `vcf-automation-mcp` rotates OAuth refresh tokens per call—avoid running two separate `vcf-automation-mcp` server processes against the same org simultaneously.
3. **Inspect or build `.package` files**:
   Use `package_pack` (or **Export .package** in the Web UI) to generate `.package` archives ready for vRO import or inspection in [vro-peekage.vercel.app](https://vro-peekage.vercel.app).

---

## Code Learning Helper

- **Learn Tab (Web UI & Antigravity MCP App)**: Practice 7 guided exercises covering ES5.1 Rhino conversion, `Properties` + `LockingSystem`, `RESTHost` `try/finally` session cleanup, vRO Actions, ABX Node.js handlers, Event Broker criteria, and Cloud Template YAML bindings. Click **Load Exercise**, edit in the center editor, and click **Check Solution** to run live automated checks and hints.
- **Explain Code**: Click **Explain Code** in the Web UI or Antigravity MCP App (or call `learn_explain_code`) to break down any open workflow, action, ABX script, blueprint, or subscription with detected SDK signatures and safety tips.
- **Antigravity Tutor Skill**: Installed with the `vro-workbench` plugin (`skills/vro-code-tutor/SKILL.md`) so you can ask Antigravity to coach you through any exercise interactively.
