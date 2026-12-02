import assert from "node:assert/strict";
import test from "node:test";

import { parseDragonsConfig } from "../../dist/config.js";

const digest = "a".repeat(64);

test("execution backend configuration is explicit, credential-free and copied", () => {
  assert.deepEqual(parseDragonsConfig({ execution: { type: "local" } }).execution, { type: "local" });
  assert.deepEqual(parseDragonsConfig({ execution: { type: "docker", image: `alpine@sha256:${digest}` } }).execution,
    { type: "docker", image: `alpine@sha256:${digest}` });
  assert.deepEqual(parseDragonsConfig({ execution: { type: "ssh", host: "build-host", remoteWorkspace: "/shared/work" } }).execution,
    { type: "ssh", host: "build-host", remoteWorkspace: "/shared/work" });
  assert.deepEqual(parseDragonsConfig({ execution: { type: "singularity", image: "/images/build.sif", engine: "apptainer" } }).execution,
    { type: "singularity", image: "/images/build.sif", engine: "apptainer" });
});

test("execution configuration rejects shell flags, extra keys, traversal and unpinned images", () => {
  const invalid = [
    { type: "docker", image: "alpine:latest" },
    { type: "docker", image: `-evil@sha256:${digest}` },
    { type: "ssh", host: "-oProxyCommand=evil", remoteWorkspace: "/shared" },
    { type: "ssh", host: "worker", remoteWorkspace: "/shared/../private" },
    { type: "ssh", host: "worker", remoteWorkspace: "/shared/./project" },
    { type: "singularity", engine: "docker", image: "/images/build.sif" },
    { type: "singularity", engine: "apptainer", image: "/images/build.sif/../other.sif" },
    { type: "local", token: "secret" },
    { type: "ssh", host: "worker", remoteWorkspace: "/shared", env: { TOKEN: "secret" } },
  ];
  for (const execution of invalid) assert.throws(() => parseDragonsConfig({ execution }), /execution/);
});
