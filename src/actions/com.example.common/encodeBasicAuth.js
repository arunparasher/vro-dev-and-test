/**
 * vRO Action: Encode Basic Auth Header Value
 * Module: com.example.common
 *
 * @param {string} username
 * @param {string} password
 * @returns {string} Basic Authorization header value
 */
if (!username || !password) {
    throw new Error("Username and password are required for Basic authentication.");
}

var raw = username + ":" + password;
var encoded;

if (typeof java !== "undefined" && java.util && java.util.Base64) {
    encoded = String(java.util.Base64.getEncoder().encodeToString(new java.lang.String(raw).getBytes("UTF-8")));
} else if (typeof Buffer !== "undefined") {
    encoded = Buffer.from(raw, "utf8").toString("base64");
} else {
    var alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    encoded = "";
    var i = 0;
    while (i < raw.length) {
        var c1 = raw.charCodeAt(i++);
        var c2 = raw.charCodeAt(i++);
        var c3 = raw.charCodeAt(i++);
        var e1 = c1 >> 2;
        var e2 = ((c1 & 3) << 4) | (c2 >> 4);
        var e3 = isNaN(c2) ? 64 : ((c2 & 15) << 2) | (c3 >> 6);
        var e4 = isNaN(c3) ? 64 : (c3 & 63);
        encoded += alphabet.charAt(e1) + alphabet.charAt(e2) +
            (e3 === 64 ? "=" : alphabet.charAt(e3)) +
            (e4 === 64 ? "=" : alphabet.charAt(e4));
    }
}

return "Basic " + encoded;
