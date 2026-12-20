// Single hook for future auth. v1 runs on the LAN / behind the reverse proxy,
// so it lets every request through. Replace the body to add auth later
// (e.g. check a header set by the proxy, or a session cookie).
export async function authHook(_request, _reply) {}
