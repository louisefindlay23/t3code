"use strict";

// Precede expo-widgets so its reverse-ordered mods create and wipe the target before assets are added.

const path = require("path");
const fs = require("fs");
const { withDangerousMod, withXcodeProject } = require("expo/config-plugins");
const { addWidgetAssetCatalog } = require("./lib/addWidgetAssetCatalog.cjs");

const TARGET_NAME = "ExpoWidgetsTarget";
const CATALOG_NAME = "Assets.xcassets";
const MARKS = ["T3Mark", "ClaudeMark", "CodexMark"];

const CATALOG_CONTENTS = JSON.stringify({ info: { author: "expo", version: 1 } }, null, 2) + "\n";
const imageSetContents = (filename) =>
  JSON.stringify(
    {
      images: [{ idiom: "universal", filename }],
      info: { author: "expo", version: 1 },
      properties: {
        "preserves-vector-representation": true,
        "template-rendering-intent": "template",
      },
    },
    null,
    2,
  ) + "\n";

function withAssetFiles(config) {
  return withDangerousMod(config, [
    "ios",
    (cfg) => {
      const catalogDir = path.join(cfg.modRequest.platformProjectRoot, TARGET_NAME, CATALOG_NAME);
      fs.mkdirSync(catalogDir, { recursive: true });
      fs.writeFileSync(path.join(catalogDir, "Contents.json"), CATALOG_CONTENTS);
      for (const mark of MARKS) {
        const svg = `${mark}.svg`;
        const imageSetDir = path.join(catalogDir, `${mark}.imageset`);
        fs.mkdirSync(imageSetDir, { recursive: true });
        fs.writeFileSync(path.join(imageSetDir, "Contents.json"), imageSetContents(svg));
        fs.copyFileSync(
          path.join(cfg.modRequest.projectRoot, "assets", "widget", svg),
          path.join(imageSetDir, svg),
        );
      }
      return cfg;
    },
  ]);
}

function withAssetWiring(config) {
  return withXcodeProject(config, (cfg) => {
    addWidgetAssetCatalog(cfg.modResults, { targetName: TARGET_NAME });
    return cfg;
  });
}

module.exports = function withWidgetLogoAsset(config) {
  return withAssetWiring(withAssetFiles(config));
};
