import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { expect, it } from "vitest";

import { HelpHubPage } from "./HelpHubPage";

it("uses the same illustrated card layout for support, FAQ and nutrition", () => {
  const markup = renderToStaticMarkup(createElement(MemoryRouter, {}, createElement(HelpHubPage)));
  const cards = markup.match(/data-help-feature=/g) ?? [];
  const illustrations = markup.match(/data-help-illustration=/g) ?? [];

  expect(cards).toHaveLength(3);
  expect(markup).toContain('data-help-feature="nutrition"');
  expect(markup).toContain('/recipe-photos/chicken-buckwheat.webp');
  expect(illustrations).toHaveLength(2);
  expect(markup).not.toContain('href="/ai"');
  expect(markup).toContain('href="/support"');
  expect(markup).toContain('href="/faq"');
  expect(markup).toContain('href="/help-center/nutrition"');
});
