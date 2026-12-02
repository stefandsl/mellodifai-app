import { render } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  pathname: "/library",
  cancelStudioRefresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => mock.pathname,
}));
vi.mock("@/lib/studio/refresh", () => ({
  cancelStudioRefresh: mock.cancelStudioRefresh,
}));

import { RefreshNavigationGuard } from "./refresh-navigation-guard";

beforeEach(() => {
  mock.pathname = "/library";
  mock.cancelStudioRefresh.mockReset();
});

it("cancels an in-flight studio refresh only when the pathname changes", () => {
  const { rerender } = render(<RefreshNavigationGuard />);
  expect(mock.cancelStudioRefresh).not.toHaveBeenCalled();

  rerender(<RefreshNavigationGuard />);
  expect(mock.cancelStudioRefresh).not.toHaveBeenCalled();

  mock.pathname = "/videos";
  rerender(<RefreshNavigationGuard />);
  expect(mock.cancelStudioRefresh).toHaveBeenCalledTimes(1);
});
