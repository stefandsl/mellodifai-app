import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import {
  PUBLISHING_OFF_MESSAGE,
  publishingOffMessage,
} from "@/lib/publishing-off";
import { PublishingOffNotice } from "./publishing-off-notice";

it("uses plain Italian with real accents, no developer env vars, and one clear action", () => {
  expect(PUBLISHING_OFF_MESSAGE).toContain("è");
  expect(PUBLISHING_OFF_MESSAGE).not.toMatch(/\be'/u);
  expect(PUBLISHING_OFF_MESSAGE).not.toContain("MELLODIFAI_ENGINE_ROOT");
  expect(PUBLISHING_OFF_MESSAGE).not.toContain("MELLODIFAI_PUBLISHING");

  render(<PublishingOffNotice lang="it" />);
  expect(screen.getByRole("status")).toHaveTextContent(PUBLISHING_OFF_MESSAGE);
  const link = screen.getByRole("link", { name: "Vai a Le tue chiavi" });
  expect(link).toHaveAttribute("href", "/settings#keys");
});

it("renders plain English with one clear action when lang is en", () => {
  render(<PublishingOffNotice lang="en" />);
  expect(screen.getByRole("status")).toHaveTextContent(
    publishingOffMessage("en"),
  );
  expect(screen.getByRole("link", { name: "Open Your keys" })).toHaveAttribute(
    "href",
    "/settings#keys",
  );
});
