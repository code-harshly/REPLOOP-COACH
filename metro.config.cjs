// Learn more https://docs.expo.io/guides/customizing-metro
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

// The COACH app shares code with CLIENTS via symlinks
// (src/features/auth, src/lib -> ../../CLIENTS/src/...). Two things are
// needed so those files behave as first-class project sources:
// 1. watchFolders: Metro must watch the real shared tree (HMR + resolution).
// 2. nodeModulesPaths (checked first, in order): every bare import — react,
//    react-native, expo-* — resolves to THIS project's node_modules no matter
//    which tree the importing file lives in. Without this, shared files pull
//    a second copy of React from CLIENTS/node_modules and the app dies at
//    startup ("property is not writable", ErrorBoundary undefined).
// NOTE: keep every CLIENTS top-level dir referenced by shared code listed
// here — Metro cannot resolve files outside roots/watchFolders, so a shared
// file's relative asset require (e.g. ../../../assets/splash.png, which
// lands in CLIENTS/assets) fails unless that dir is watched.
config.watchFolders = [
  path.resolve(__dirname, '../CLIENTS/src'),
  path.resolve(__dirname, '../CLIENTS/assets'),
];
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules')];

module.exports = config;
