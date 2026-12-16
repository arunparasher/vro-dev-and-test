/**
 * Sample vRO Scriptable Task: Authenticated Resource Lookup
 *
 * Inputs:
 *   @param {REST:RESTHost} restHost - Target REST Host configured in vRO.
 *   @param {string} username - API username.
 *   @param {string} password - API password.
 *   @param {string} resourceName - Name of the resource to find.
 *
 * Outputs:
 *   @param {boolean} isSuccess
 *   @param {string} errorMsg
 *   @param {string} matchedResourceJson
 */

var isSuccess = false;
var errorMsg = "";
var matchedResourceJson = "";

(function () {
    var sessionToken = null;
    var common = System.getModule("com.example.common");

    try {
        if (!restHost) {
            throw new Error("Input 'restHost' is required.");
        }
        if (!resourceName || String(resourceName).replace(/^\s+|\s+$/g, "") === "") {
            throw new Error("Input 'resourceName' is required.");
        }

        System.log("Starting resource lookup for '" + resourceName + "'...");

        var authHeader = common.encodeBasicAuth(username, password);
        var loginResp = common.executeJsonRequest(restHost, "POST", "/v1/auth/login", null, {
            "Authorization": authHeader
        });

        if (loginResp.statusCode !== 200 && loginResp.statusCode !== 201) {
            throw new Error("Authentication failed with status " + loginResp.statusCode);
        }

        sessionToken = common.getHeaderIgnoreCase(loginResp.headers, "x-vro-session");
        if (!sessionToken && loginResp.body && loginResp.body.token) {
            sessionToken = loginResp.body.token;
        }
        if (!sessionToken) {
            throw new Error("Session token missing from authentication response.");
        }

        var authHeaders = { "x-vro-session": sessionToken };

        try {
            var listResp = common.executeJsonRequest(restHost, "GET", "/v1/resources", null, authHeaders);
            if (listResp.statusCode !== 200) {
                throw new Error("Failed to fetch resources. Status: " + listResp.statusCode);
            }

            var resources = listResp.body || [];
            var target = null;
            var expectedName = String(resourceName).toLowerCase();

            for (var i = 0; i < resources.length; i++) {
                if (resources[i].name && String(resources[i].name).toLowerCase() === expectedName) {
                    target = resources[i];
                    break;
                }
            }

            if (!target) {
                throw new Error("Resource '" + resourceName + "' was not found.");
            }

            matchedResourceJson = JSON.stringify(target);
            isSuccess = true;
            System.log("Found resource '" + target.name + "' (ID: " + target.id + ").");
        } finally {
            var logoutResp = common.executeJsonRequest(restHost, "DELETE", "/v1/auth/logout", null, authHeaders);
            if (logoutResp.statusCode === 200 || logoutResp.statusCode === 204) {
                System.log("Session logged out cleanly.");
            } else {
                System.warn("Session logout returned status " + logoutResp.statusCode);
            }
        }
    } catch (err) {
        isSuccess = false;
        errorMsg = err && err.message ? err.message : String(err);
        System.error("Workflow failed: " + errorMsg);
    }
})();
