"use strict";

const { contextBridge } = require("electron");

try {
    contextBridge.exposeInMainWorld("StarMod", {
        loader: true,
        version: "8.0.0"
    });
} catch {}
