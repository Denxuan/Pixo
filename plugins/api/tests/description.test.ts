import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import DescriptionPreview from "@plugins/api/ui/components/DescriptionPreview";

test("API documentation renders headings, tables and literal code", () => {
  const source = "# GET /users\n\n| key | type |\n| --- | --- |\n| id | string |\n\n```json\n{\"id\":1}\n```";
  const html = renderToStaticMarkup(createElement(DescriptionPreview, { source }));
  expect(html).toContain("<h1>GET /users</h1>");
  expect(html).toContain("<td>id</td>");
  expect(html).toContain('class="language-json"');
});

test("imported Markdown cannot load images, run HTML or navigate the plugin", () => {
  const source = "![diagram](https://example.org/pixel) [docs](https://example.org)\n\n<script>alert(1)</script>";
  const html = renderToStaticMarkup(createElement(DescriptionPreview, { source }));
  expect(html).toContain("diagram");
  expect(html).toContain("docs");
  expect(html).not.toMatch(/<img|<script|href=|src=|alert\\(1\\)/);
});
