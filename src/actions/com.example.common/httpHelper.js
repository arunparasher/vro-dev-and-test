/**
 * vRO Action Helper Module: HTTP/JSON Request Helper
 * Module: com.example.common
 * Note: Written in strict ES5.1 for VMware Aria Orchestrator (Rhino) compatibility.
 */

/**
 * Executes a JSON REST request against a configured vRO RESTHost.
 *
 * @param {REST:RESTHost} restHost
 * @param {string} method
 * @param {string} endpoint
 * @param {Object|null} payload
 * @param {Object|null} headers
 * @returns {{ statusCode: number, body: *, rawContent: string, headers: Object }}
 */
function executeJsonRequest(restHost, method, endpoint, payload, headers) {
    if (!restHost) {
        throw new Error("RESTHost instance is required.");
    }

    var content = payload ? JSON.stringify(payload) : "";
    var request = restHost.createRequest(method, endpoint, content);

    request.setHeader("Content-Type", "application/json");
    request.setHeader("Accept", "application/json");

    if (headers) {
        for (var key in headers) {
            if (Object.prototype.hasOwnProperty.call(headers, key)) {
                request.setHeader(key, headers[key]);
            }
        }
    }

    var response = request.execute();
    var rawContent = response.contentAsString || "";
    var parsedBody = null;

    if (rawContent) {
        try {
            parsedBody = JSON.parse(rawContent);
        } catch (e) {
            parsedBody = rawContent;
        }
    }

    return {
        statusCode: response.statusCode,
        body: parsedBody,
        rawContent: rawContent,
        headers: response.headers
    };
}

/**
 * Extracts a header case-insensitively from either a Java Map or JS object.
 *
 * @param {Object} headers
 * @param {string} headerName
 * @returns {string|null}
 */
function getHeaderIgnoreCase(headers, headerName) {
    if (!headers || !headerName) {
        return null;
    }
    var target = String(headerName).toLowerCase();

    if (typeof headers.keySet === "function") {
        var iterator = headers.keySet().iterator();
        while (iterator.hasNext()) {
            var key = iterator.next();
            if (String(key).toLowerCase() === target) {
                return headers.get(key);
            }
        }
        return null;
    }

    for (var prop in headers) {
        if (Object.prototype.hasOwnProperty.call(headers, prop) && prop.toLowerCase() === target) {
            return headers[prop];
        }
    }
    return null;
}
