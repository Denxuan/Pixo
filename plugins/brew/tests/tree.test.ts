import { expect, test } from "vitest";

import type { BrewPackage } from "@plugins/brew/ui/types";
import { ancestorKeys, branchKeys, dependencyTree, toTableRows } from "@plugins/brew/ui/tree";

function pkg(name: string, dependencies: string[] = [], requested = true): BrewPackage {
  return {
    id: `formula:${name}`,
    kind: "formula",
    name,
    displayName: name,
    installedVersion: "1",
    currentVersion: null,
    pinned: false,
    updatable: false,
    selfUpdating: false,
    appName: null,
    dependencies,
    requested,
  };
}

test("direct dependencies nest under the package that uses them", () => {
  const git = pkg("git", ["formula:curl", "formula:pcre2"]);
  const curl = pkg("curl", ["formula:openssl"], false);
  const openssl = pkg("openssl", [], false);
  const pcre2 = pkg("pcre2", [], false);
  const starship = pkg("starship");
  const tree = dependencyTree([curl, git, openssl, pcre2, starship], "all", "");
  expect(tree.map((node) => node.item.name)).toEqual(["git", "starship"]);
  const gitNode = tree[0];
  expect(gitNode.children.map((node) => node.item.name)).toEqual(["curl", "pcre2"]);
  expect(gitNode.children[0].children.map((node) => node.item.name)).toEqual(["openssl"]);
  expect(gitNode.anchor).toBe(true);
  expect(gitNode.children[0].anchor).toBe(true);
});

test("a dependency cycle still appears once", () => {
  const left = pkg("left", ["formula:right"]);
  const right = pkg("right", ["formula:left"]);
  const tree = dependencyTree([left, right], "all", "");
  expect(tree).toHaveLength(1);
  expect(tree[0].item.name).toBe("left");
  expect(tree[0].children.map((node) => node.item.name)).toEqual(["right"]);
  expect(tree[0].children[0].children).toEqual([]);
});

test("table rows use a path key and omit empty children", () => {
  const git = pkg("git", ["formula:curl"]);
  const curl = pkg("curl", [], false);
  const starship = pkg("starship");
  const rows = toTableRows(dependencyTree([git, curl, starship], "all", ""));
  expect(rows.map((row) => row.key)).toEqual(["formula:git", "formula:starship"]);
  expect(rows[0].children?.map((row) => row.key)).toEqual(["formula:git/formula:curl"]);
  expect(rows[0].children?.[0].children).toBeUndefined();
  expect(rows[1].children).toBeUndefined();
  expect(branchKeys(rows)).toEqual(["formula:git"]);
  expect(ancestorKeys(rows, "formula:curl")).toEqual(["formula:git"]);
  expect(ancestorKeys(rows, "formula:starship")).toEqual([]);
});

test("search keeps the path to a matching dependency", () => {
  const git = pkg("git", ["formula:curl"]);
  const curl = pkg("curl", [], false);
  const starship = pkg("starship");
  const tree = dependencyTree([git, curl, starship], "all", "curl");
  expect(tree.map((node) => node.item.name)).toEqual(["git"]);
  expect(tree[0].children.map((node) => node.item.name)).toEqual(["curl"]);
});
