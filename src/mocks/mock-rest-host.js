/**
 * Configurable in-memory mock for vRO REST:RESTHost, RESTRequest, and RESTResponse.
 * Mirrors vRO Rhino behavior, including Java-Map-compatible response headers.
 */

'use strict';

/**
 * Normalizes route definitions into an ordered list of route matchers.
 * Supports either an array of `{ method, path, handler }` objects or a map
 * keyed by `"METHOD /path"`.
 *
 * @param {Array|Object} routes
 * @returns {Array<{method: string, path: string|RegExp, handler: Function|Object}>}
 */
function normalizeRoutes(routes) {
    if (!routes) {
        return [];
    }
    if (Array.isArray(routes)) {
        return routes.map(function (route) {
            return {
                method: String(route.method || 'GET').toUpperCase(),
                path: route.path,
                handler: route.handler
            };
        });
    }
    return Object.keys(routes).map(function (key) {
        const parts = key.trim().split(/\s+/);
        const method = parts.length > 1 ? parts[0].toUpperCase() : 'GET';
        const routePath = parts.length > 1 ? parts.slice(1).join(' ') : parts[0];
        return {
            method: method,
            path: routePath,
            handler: routes[key]
        };
    });
}

/**
 * Wraps plain response headers so vRO scripts can read them either as a
 * Java Map (`headers.get(name)` / `headers.keySet().iterator()`) or via `for..in`.
 *
 * @param {Object} rawHeaders
 * @returns {Object}
 */
function createVroHeaders(rawHeaders) {
    const source = rawHeaders || {};
    const keys = Object.keys(source);
    const headersObj = {};

    for (let i = 0; i < keys.length; i++) {
        headersObj[keys[i]] = source[keys[i]];
    }

    Object.defineProperty(headersObj, 'get', {
        enumerable: false,
        value: function (name) {
            const target = String(name).toLowerCase();
            for (let i = 0; i < keys.length; i++) {
                if (keys[i].toLowerCase() === target) {
                    return source[keys[i]];
                }
            }
            return null;
        }
    });

    Object.defineProperty(headersObj, 'keySet', {
        enumerable: false,
        value: function () {
            return {
                iterator: function () {
                    let index = 0;
                    return {
                        hasNext: function () {
                            return index < keys.length;
                        },
                        next: function () {
                            return keys[index++];
                        }
                    };
                }
            };
        }
    });

    return headersObj;
}

/**
 * Matches a route path against an incoming request URL.
 * Supports exact strings, `:param` segments, and RegExp patterns.
 *
 * @param {string|RegExp} pattern
 * @param {string} url
 * @returns {Object|null} Captured parameters map if matched, otherwise null.
 */
function matchPath(pattern, url) {
    const cleanUrl = String(url).split('?')[0];
    if (pattern instanceof RegExp) {
        const match = cleanUrl.match(pattern);
        return match ? { groups: match.slice(1) } : null;
    }
    if (pattern === cleanUrl) {
        return {};
    }
    const patternParts = String(pattern).split('/');
    const urlParts = cleanUrl.split('/');
    if (patternParts.length !== urlParts.length) {
        return null;
    }
    const params = {};
    for (let i = 0; i < patternParts.length; i++) {
        if (patternParts[i].startsWith(':')) {
            params[patternParts[i].slice(1)] = decodeURIComponent(urlParts[i]);
        } else if (patternParts[i] !== urlParts[i]) {
            return null;
        }
    }
    return params;
}

/**
 * Converts a route response body into a serialized HTTP body string.
 *
 * @param {*} body
 * @returns {string}
 */
function serializeBody(body) {
    if (body === undefined || body === null) {
        return '';
    }
    return typeof body === 'string' ? body : JSON.stringify(body);
}

/**
 * Creates a mock vRO RESTHost instance.
 *
 * @param {Object} [options]
 * @param {string} [options.name='MockRESTHost']
 * @param {Array|Object} [options.routes]
 * @param {Object} [options.defaultResponse]
 * @returns {Object}
 */
function createMockRestHost(options) {
    const opts = options || {};
    const routes = normalizeRoutes(opts.routes);
    const callLog = [];
    const defaultResponse = opts.defaultResponse || {
        statusCode: 404,
        body: { message: 'Not Found' },
        headers: {}
    };

    function resolveResponse(requestInfo) {
        for (let i = 0; i < routes.length; i++) {
            const route = routes[i];
            if (route.method !== requestInfo.method) {
                continue;
            }
            const params = matchPath(route.path, requestInfo.url);
            if (!params) {
                continue;
            }
            const result = typeof route.handler === 'function'
                ? route.handler(Object.assign({}, requestInfo, { params: params }))
                : route.handler;
            return result || defaultResponse;
        }
        return defaultResponse;
    }

    return {
        name: opts.name || 'MockRESTHost',

        /**
         * Registers an additional route at runtime.
         */
        addRoute: function (method, routePath, handler) {
            routes.push({
                method: String(method || 'GET').toUpperCase(),
                path: routePath,
                handler: handler
            });
        },

        /**
         * Returns a shallow copy of all recorded REST requests.
         */
        getCalls: function () {
            return callLog.slice();
        },

        /**
         * Clears the recorded REST request log.
         */
        resetCalls: function () {
            callLog.length = 0;
        },

        /**
         * vRO RESTHost.createRequest(method, url, content)
         */
        createRequest: function (method, url, content) {
            const reqMethod = String(method || 'GET').toUpperCase();
            const reqHeaders = {};
            let contentType = '';

            return {
                get contentType() {
                    return contentType;
                },
                set contentType(val) {
                    contentType = val;
                    reqHeaders['Content-Type'] = val;
                },
                setHeader: function (headerName, headerValue) {
                    reqHeaders[headerName] = headerValue;
                },
                execute: function () {
                    let parsedBody = null;
                    if (content !== undefined && content !== null && content !== '') {
                        if (typeof content === 'string') {
                            try {
                                parsedBody = JSON.parse(content);
                            } catch (e) {
                                parsedBody = content;
                            }
                        } else {
                            parsedBody = content;
                        }
                    }

                    const requestInfo = {
                        method: reqMethod,
                        url: url,
                        headers: Object.assign({}, reqHeaders),
                        rawContent: content === undefined || content === null ? '' : String(content),
                        body: parsedBody
                    };

                    callLog.push(requestInfo);

                    const res = resolveResponse(requestInfo);
                    const contentAsString = res.contentAsString !== undefined
                        ? String(res.contentAsString)
                        : serializeBody(res.body !== undefined ? res.body : res.content);

                    return {
                        statusCode: res.statusCode !== undefined ? res.statusCode : 200,
                        contentAsString: contentAsString,
                        headers: createVroHeaders(res.headers)
                    };
                }
            };
        }
    };
}

module.exports = {
    createMockRestHost: createMockRestHost,
    createVroHeaders: createVroHeaders
};
