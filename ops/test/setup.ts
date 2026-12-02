import { afterAll, vi } from "vitest";

// Reused workers retain their environment across VMs. Restore stubs before
// leaving the VM that recorded the original values.
afterAll(() => vi.unstubAllEnvs());
