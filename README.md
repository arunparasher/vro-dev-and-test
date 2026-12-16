# vro-dev-and-test

Local JavaScript (ES5.1 / Rhino-compatible) development, simulation, and automated testing toolkit for **VMware Aria Automation Orchestrator / vRealize Orchestrator (vRO)**.

Write vRO Scriptable Tasks and Actions locally, validate ES5.1 compatibility before pasting or importing into vRO, and run fast unit tests against simulated vRO globals (`System`, `Server`, `Properties`, `LockingSystem`, `RESTHost`).

---

## Architecture

```mermaid
flowchart LR
    Tests["tests/*.test.js (node --test)"] --> Runner["src/runtime/runner.js"]
    Runner --> Context["src/runtime/vro-context.js"]
    Context --> RestMock["src/mocks/mock-rest-host.js"]
    Context --> Actions["src/actions/<module>/*.js"]
    Runner --> Workflows["src/workflows/*.js"]
    Validator["scripts/validate-es5.js"] --> Actions
    Validator --> Workflows
```

---

## Project Structure

```text
vro-dev-and-test/
├── scripts/
│   └── validate-es5.js               # ES5.1/Rhino validator CLI for actions & workflows
├── src/
│   ├── actions/
│   │   └── com.example.common/       # vRO Action modules (loaded via System.getModule)
│   │       ├── encodeBasicAuth.js    # Classic vRO return-style action
│   │       └── httpHelper.js         # Reusable REST/JSON action helpers
│   ├── mocks/
│   │   ├── mock-rest-host.js         # In-memory REST:RESTHost/RESTRequest/RESTResponse mock
│   │   └── mock-http-server.js       # Optional standalone HTTP server for external testing
│   ├── runtime/
│   │   ├── vro-context.js            # Simulated System, Server, Properties, LockingSystem globals
│   │   └── runner.js                 # runScriptCode(), runScriptFile(), runAction()
│   ├── validator/
│   │   └── es5-validator.js          # Zero-dependency ES5.1 syntax checker
│   └── workflows/
│       └── sample-rest-workflow.js   # Sample Scriptable Task workflow
└── tests/
    ├── es5-validator.test.js
    ├── mock-http-server.test.js
    ├── sample-workflow.test.js
    └── vro-runtime.test.js
```

---

## Quick Start

Requires **Node.js >= 18** with zero external npm dependencies.

```bash
# Run ES5.1 validation and all unit/integration tests
npm run check

# Run tests only
npm test

# Validate vRO actions and workflows for ES5.1/Rhino compliance
npm run validate:es5

# Start standalone local HTTP mock server (default port 9669)
npm run mock-server
```

---

## Developing vRO Scripts & Actions

### 1. Scriptable Tasks (`src/workflows/*.js`)
Write tasks in strict ES5.1 (`var`, `function`, no `let`/`const`/`=>`/template literals) and test them locally using `runScriptFile`:

```javascript
const { runScriptFile } = require('./src/runtime/runner');
const { createMockRestHost } = require('./src/mocks/mock-rest-host');

const restHost = createMockRestHost({
  routes: {
    'GET /v1/status': { statusCode: 200, body: { ok: true } }
  }
});

const result = runScriptFile('./src/workflows/my-workflow.js', {
  restHost,
  inputs: { vmName: 'web-01' },
  outputs: { isSuccess: false, errorMsg: '' }
});
```

### 2. Action Modules (`src/actions/<module-name>/*.js`)
Any `.js` file placed under `src/actions/<module-name>/` is automatically resolved by `System.getModule("<module-name>")` inside the simulator. Both classic vRO action bodies (using `@param` JSDoc + top-level `return`) and multi-function helper modules are supported.

### 3. Standalone Mock HTTP Server
Run `npm run mock-server` (or set `MOCK_PORT=8080 npm run mock-server`) to expose an HTTP endpoint with:
- `GET /__health` — Server status
- `GET /__calls` — Inspect recorded requests
- `POST /__reset` — Reset mock state and call logs
- `POST /v1/auth/login`, `GET /v1/resources`, `DELETE /v1/auth/logout` — Sample endpoints
