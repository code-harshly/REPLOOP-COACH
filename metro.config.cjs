// Learn more https://docs.expo.io/guides/customizing-metro
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

// Shared code from CLIENTS now lives inside this project (src/features/auth,
// src/lib), so no external watchFolders are needed. Force every bare import
// to resolve from THIS project's node_modules so only one copy of React loads.
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules')];

module.exports = config;
