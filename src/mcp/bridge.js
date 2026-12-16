/**
 * External MCP Client Bridge for connecting vro-dev-and-test to:
 *   - vcf-orchestrator-mcp (stdio)
 *   - vcf-automation-mcp (stdio)
 *   - modernvroapi.in (Streamable HTTP)
 *   - Any custom stdio or Streamable HTTP MCP server configured in `mcp-servers.json`.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');

const DEFAULT_SERVERS = {
    modernvroapi: {
        type: 'http',
        url: 'https://modernvroapi.in/api/mcp',
        description: 'Remote modernvroapi.in vRO SDK MCP server (read-only, unauthenticated)'
    }
};

/**
 * Resolves `mcp-servers.json` or `.mcp.json` in `projectRoot` if present.
 */
function loadBridgeConfig(projectRoot, explicitConfigPath) {
    const root = projectRoot || process.cwd();
    const candidates = explicitConfigPath
        ? [path.resolve(explicitConfigPath)]
        : [path.join(root, 'mcp-servers.json'), path.join(root, '.mcp.json')];

    const servers = Object.assign({}, DEFAULT_SERVERS);
    for (let i = 0; i < candidates.length; i++) {
        const file = candidates[i];
        if (fs.existsSync(file)) {
            try {
                const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
                const declared = parsed.mcpServers || parsed.servers || {};
                Object.keys(declared).forEach(function (name) {
                    servers[name] = declared[name];
                });
                break;
            } catch (e) {
                throw new Error('Failed to parse MCP config ' + file + ': ' + e.message);
            }
        }
    }
    return servers;
}

/**
 * Creates an MCP client bridge manager.
 *
 * @param {Object} [options]
 * @param {string} [options.projectRoot]
 * @param {string} [options.configPath]
 * @param {Object} [options.servers] - Explicit server map `{ [name]: config }`.
 * @param {Function} [options.transportFactory] - Optional `(name, cfg) => Transport` hook for testing.
 */
function createMcpBridge(options) {
    const opts = options || {};
    const projectRoot = opts.projectRoot || path.resolve(__dirname, '../..');
    const serverConfigs = Object.assign(
        {},
        loadBridgeConfig(projectRoot, opts.configPath),
        opts.servers || {}
    );

    const sessions = new Map();

    function createTransportFor(name, cfg) {
        if (typeof opts.transportFactory === 'function') {
            return opts.transportFactory(name, cfg);
        }
        if (cfg.url || cfg.type === 'http') {
            return new StreamableHTTPClientTransport(new URL(cfg.url));
        }
        if (!cfg.command) {
            throw new Error("MCP server '" + name + "' requires either 'command' (stdio) or 'url' (http).");
        }
        return new StdioClientTransport({
            command: cfg.command,
            args: cfg.args || [],
            env: Object.assign({}, process.env, cfg.env || {}),
            cwd: cfg.cwd || projectRoot
        });
    }

    async function connect(name) {
        const cfg = serverConfigs[name];
        if (!cfg) {
            throw new Error("Unknown MCP server '" + name + "'.");
        }

        const existing = sessions.get(name);
        if (existing && existing.status === 'connected') {
            return existing;
        }

        const client = new Client(
            { name: 'vro-dev-and-test-bridge', version: '0.2.0' },
            { capabilities: {} }
        );
        const transport = createTransportFor(name, cfg);

        try {
            await client.connect(transport);
            const toolsRes = await client.listTools();
            const entry = {
                name: name,
                status: 'connected',
                client: client,
                transport: transport,
                tools: (toolsRes && toolsRes.tools) || [],
                error: null
            };
            sessions.set(name, entry);
            return entry;
        } catch (err) {
            const message = err && err.message ? err.message : String(err);
            sessions.set(name, {
                name: name,
                status: 'error',
                client: null,
                transport: null,
                tools: [],
                error: message
            });
            throw err;
        }
    }

    async function disconnect(name) {
        const entry = sessions.get(name);
        if (entry && entry.client) {
            try {
                await entry.client.close();
            } catch (e) {
                // Ignore close errors
            }
        }
        sessions.delete(name);
    }

    async function disconnectAll() {
        const names = Array.from(sessions.keys());
        for (let i = 0; i < names.length; i++) {
            await disconnect(names[i]);
        }
    }

    function listServers() {
        return Object.keys(serverConfigs).map(function (name) {
            const cfg = serverConfigs[name];
            const session = sessions.get(name);
            return {
                name: name,
                transport: cfg.url || cfg.type === 'http' ? 'http' : 'stdio',
                target: cfg.url || [cfg.command].concat(cfg.args || []).join(' '),
                description: cfg.description || '',
                status: session ? session.status : 'disconnected',
                error: session ? session.error : null,
                toolCount: session ? session.tools.length : 0,
                tools: session ? session.tools.map(function (t) {
                    return { name: t.name, description: t.description || '' };
                }) : []
            };
        });
    }

    function registerServer(name, cfg) {
        serverConfigs[name] = cfg;
    }

    async function listTools(name) {
        const session = await connect(name);
        return session.tools;
    }

    async function callTool(name, toolName, args) {
        const session = await connect(name);
        return session.client.callTool({
            name: toolName,
            arguments: args || {}
        });
    }

    return {
        listServers: listServers,
        registerServer: registerServer,
        connect: connect,
        disconnect: disconnect,
        disconnectAll: disconnectAll,
        listTools: listTools,
        callTool: callTool
    };
}

module.exports = {
    createMcpBridge: createMcpBridge,
    loadBridgeConfig: loadBridgeConfig
};
