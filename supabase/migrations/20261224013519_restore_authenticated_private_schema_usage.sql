-- Authenticated PostgREST RPC wrappers call private security-definer implementations
-- injected by the platform. Restore schema traversal without granting execution
-- on private functions or exposing the private schema through PostgREST.
GRANT USAGE ON SCHEMA private TO authenticated;
