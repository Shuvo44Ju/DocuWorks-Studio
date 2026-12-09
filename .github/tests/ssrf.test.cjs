const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const root = path.resolve(__dirname, "../..");

// The /api/download proxy fetches a user-supplied URL from inside Cloudflare's
// network. Any address that reaches the Worker's own network, the cloud
// metadata service, or a private range is a server-side request forgery (SSRF)
// hole, so the classifier must fail closed.

const MUST_BLOCK = [
  // loopback and unspecified
  "127.0.0.1", "127.1.2.3", "0.0.0.0", "0", "::1", "::", "[::1]", "[0:0:0:0:0:0:0:1]",
  // hostnames and local suffixes
  "localhost", "localhost.", "LOCALHOST", "app.internal", "printer.local", "x.home.arpa",
  "anything.localhost",
  // link-local, incl. the cloud metadata endpoint
  "169.254.169.254", "[fe80::1]", "[fe80::1%eth0]",
  // private ranges
  "10.0.0.5", "172.16.0.1", "172.31.255.255", "192.168.1.1", "100.64.0.1",
  // reserved / special-use
  "192.0.0.1", "198.18.0.1", "224.0.0.1", "255.255.255.255",
  "[fd00::1]", "[fc00::1]", "[ff02::1]", "[2001:db8::1]",
  // IPv4 embedded in IPv6 — the bypass this test was added for
  "[::ffff:127.0.0.1]", "[::ffff:169.254.169.254]", "[::ffff:7f00:1]",
  "[::ffff:a9fe:a9fe]", "[::ffff:10.0.0.1]", "[::ffff:192.168.0.1]",
  "[::127.0.0.1]", "[64:ff9b::7f00:1]", "[2002:7f00:1::]",
  // empty input must not be treated as public
  "", "   "
];

const MUST_ALLOW = [
  "example.com", "files.example.org", "a.b.c.example.com",
  "8.8.8.8", "1.1.1.1", "93.184.216.34",
  // just outside the private ranges
  "172.15.255.255", "172.32.0.1", "11.0.0.1",
  "[2606:4700:4700::1111]"
];

test("download proxy blocks loopback, private, link-local and metadata addresses", async () => {
  const { isPrivateHost } = await import(pathToFileURL(path.join(root, "worker.js")).href);
  for (const host of MUST_BLOCK) {
    assert.equal(isPrivateHost(host), true, `should block ${JSON.stringify(host)}`);
  }
});

test("download proxy still allows ordinary public destinations", async () => {
  const { isPrivateHost } = await import(pathToFileURL(path.join(root, "worker.js")).href);
  for (const host of MUST_ALLOW) {
    assert.equal(isPrivateHost(host), false, `should allow ${JSON.stringify(host)}`);
  }
});

test("IPv4-mapped IPv6 is decoded to bytes instead of string-matched", async () => {
  const { isPrivateHost } = await import(pathToFileURL(path.join(root, "worker.js")).href);
  // These are the exact hostnames the URL parser produces for the bypass URLs.
  // A prefix-matching guard sees "::ffff:7f00:1" and never notices "127.0.0.1".
  assert.equal(isPrivateHost("[::ffff:7f00:1]"), true);
  assert.equal(isPrivateHost("[::ffff:a9fe:a9fe]"), true);
  // ...but a mapped *public* address must not be rejected along with them.
  assert.equal(isPrivateHost("[::ffff:808:808]"), false); // 8.8.8.8
});

test("a trailing root dot cannot evade a local suffix rule", async () => {
  const { isPrivateHost } = await import(pathToFileURL(path.join(root, "worker.js")).href);
  assert.equal(isPrivateHost("localhost."), true);
  assert.equal(isPrivateHost("app.internal."), true);
});
