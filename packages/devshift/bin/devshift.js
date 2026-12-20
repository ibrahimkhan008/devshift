#!/usr/bin/env node
// The bare `devshift` package is a thin launcher: the CLI itself ships as
// @devshift/cli (also installable directly). `npx devshift` lands here.
import("@devshift/cli/dist/devshift.js");
