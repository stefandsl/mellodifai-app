import { afterAll, vi } from "vitest";

// Worker threads retain their environment across VMs. Restore stubs before
// leaving the VM that recorded the original values.
afterAll(() => vi.unstubAllEnvs());
