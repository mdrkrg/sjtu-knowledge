# Change-Aware CI and Container Build Specification

## Problem Statement

The repository has three independently deployable applications but only one Web-oriented container build and one monolithic GitLab CI pipeline. The current pipeline repeatedly verifies unrelated applications, does not verify the Provisioning Portal comprehensively, publishes all container output through one image namespace, and cannot safely determine which application images are affected by shared workspace package changes.

Maintainers need a branch pipeline that verifies and containerizes only the affected applications without allowing later unrelated commits to hide earlier branch changes. Operators need immutable, independently versioned images for manual deployment. The CI refactor must first prove that all three application build paths work; deployment automation is not part of this change.

## Solution

Introduce one self-contained CI branch per deployable application. Each branch consists of an application release gate followed by one container job. Application branches run concurrently, while each container job waits only for its corresponding release gate and the conditional dependency audit.

The affected application set is derived from application source paths, direct workspace dependencies, and root build infrastructure. Non-default branches are compared against the default branch so that every unmerged application change remains covered. The default branch uses the current push change set. Application-prefixed release tags select exactly one application without relying on an ambiguous tag diff baseline.

Each application receives its own Dockerfile, while the repository root remains the Docker build context. Ordinary branches build affected `linux/amd64` images without publishing them. The default branch publishes immutable commit-SHA tags and updates each affected application's `latest` convenience tag. Valid application release tags publish the commit SHA and the selected SemVer tag without updating `latest`.

## User Stories

1. As a maintainer, I want a Web-only change to verify and build only Web, so that unrelated Provisioning work does not consume CI time.
2. As a maintainer, I want a Provisioning Portal-only change to verify and build only the Provisioning Portal, so that its feedback remains focused.
3. As a maintainer, I want a Provisioning Daemon-only change to verify and build only the Provisioning Daemon, so that unrelated browser applications do not delay it.
4. As a maintainer, I want a shared WeKnora SDK change to affect Web and the Provisioning Daemon, so that every direct consumer is verified and containerized.
5. As a maintainer, I want a shared Provisioning Core change to affect the Provisioning Portal and Provisioning Daemon, so that both direct consumers are covered.
6. As a maintainer, I want workspace lockfile and root package configuration changes to affect all three applications, so that dependency graph changes cannot bypass a release gate.
7. As a maintainer, I want Docker ignore changes to rebuild all three images, so that image inputs remain verified.
8. As a maintainer, I want an application Dockerfile change to affect only that application, so that container changes do not trigger unrelated builds.
9. As a maintainer, I want CI configuration changes to create all three application branches, so that a CI refactor exercises every changed rule and job.
10. As a maintainer, I want documentation-only changes to avoid application image builds, so that weightless changes do not consume container runners.
11. As a branch author, I want affected applications calculated against the default branch, so that a later documentation commit cannot conceal an earlier unmerged application change.
12. As a maintainer, I want default-branch changes calculated from the current push, so that already integrated history is not rebuilt indefinitely.
13. As a maintainer, I want each application release gate to run before its container build, so that failed code does not produce a publishable image.
14. As a maintainer, I want independent application release gates to run concurrently, so that total pipeline time approaches the slowest affected application rather than their sum.
15. As a maintainer, I want independent container builds to run concurrently after their corresponding gates pass, so that unrelated build branches do not serialize.
16. As a maintainer, I want each application release gate to include its direct workspace dependencies, so that the branch is self-contained and does not rely on conditional cross-application artifacts.
17. As a maintainer, I accept repeated shared-package verification across affected application branches, so that the CI graph remains explicit and reliable.
18. As a maintainer, I want Provisioning Core tests to use PostgreSQL 18 in both Provisioning release gates, so that real persistence behavior blocks broken Provisioning images.
19. As a maintainer, I want the Provisioning Portal to run its existing generation, formatting, type, and unit-test capabilities, so that it receives a real release gate rather than partial coverage.
20. As a maintainer, I want existing Web and WeKnora SDK coverage reports retained for one week, so that the CI refactor does not reduce existing quality feedback.
21. As a maintainer, I want Web browser tests to remain visible but non-blocking, so that this structural refactor does not silently change the current browser-test policy.
22. As a security maintainer, I want production dependency auditing to run once when dependency manifests change, so that high-severity dependency findings block affected image builds without duplicate audits.
23. As a security maintainer, I want a valid application release tag to run dependency auditing, so that a release is not published without checking its resolved production dependencies.
24. As a branch author, I want ordinary branches to build real container images without registry login or push, so that container assembly errors are found before merge without creating registry garbage.
25. As a release operator, I want affected default-branch images published under immutable commit-SHA tags, so that every deployable artifact is traceable to source.
26. As a developer, I want affected default-branch images to update an application-local `latest` tag, so that non-production consumers have a convenient moving reference.
27. As a release operator, I want each application stored in a separate Registry subrepository, so that image histories and cleanup policies do not share one tag namespace.
28. As a release operator, I want release tags prefixed by application name, so that the independently versioned deployment target is explicit.
29. As a release operator, I want stable and prerelease SemVer tags accepted, so that release candidates and stable releases use the same controlled pipeline.
30. As a release operator, I want invalid application or version tags rejected, so that misspelled releases do not silently succeed or pollute the Registry.
31. As a release operator, I want release tags to leave `latest` unchanged, so that only integration on the default branch controls that convenience tag.
32. As an operator, I want each production container to run as the non-root Node user, so that application credentials and runtime processes do not receive unnecessary container privileges.
33. As a maintainer, I want all container builds to target `linux/amd64` explicitly, so that runner architecture changes cannot silently alter published artifacts.
34. As a maintainer, I want Node 26 and pnpm 12.5.1 used consistently in CI and Docker builds, so that the build environment satisfies the repository's declared toolchain contract.
35. As a maintainer, I want each Dockerfile to perform a complete reproducible application build from repository inputs, so that GitLab-specific build artifacts are not required for local or CI image construction.
36. As a maintainer, I want the Provisioning Daemon to retain its existing Node 26 native TypeScript runtime model, so that CI restructuring does not introduce an unrelated compilation migration.
37. As an operator, I want CI to stop after publishing images, so that manual Compose deployment remains an explicit operational action.
38. As an operator, I want each application's deployed image SHA controlled independently, so that changing one application does not force unrelated application deployment.
39. As a maintainer, I want the existing unused standalone Web build artifact job removed, so that production builds are not duplicated outside the actual Docker delivery path.
40. As a maintainer, I want real GitLab branch-pipeline behavior verified after local checks, so that GitLab-specific change rules and job dependencies are proven by the actual runner.

## Implementation Decisions

- The three deployable applications are Web, Provisioning Portal, and Provisioning Daemon. Each application owns one CI release gate, one container job, one Dockerfile, and one Registry subrepository.
- The **Affected Application Set** is CI terminology, not product-domain vocabulary. It is the set of deployable applications selected by a branch change baseline or an application release tag.
- Web is affected by Web changes and WeKnora SDK changes.
- Provisioning Portal is affected by Provisioning Portal changes and Provisioning Core changes.
- Provisioning Daemon is affected by Provisioning Daemon changes, Provisioning Core changes, and WeKnora SDK changes.
- Root package manifests, the workspace lockfile, workspace configuration, shared root build configuration, Docker ignore configuration, and CI configuration affect all applications. Pure documentation and Compose deployment configuration do not affect application builds in this specification.
- Each application's complete change rules live in one hidden GitLab template and are reused unchanged by that application's release gate and container job. Rules are not assembled by relying on array merging through inheritance.
- Pipelines are branch- and tag-based only. Merge request pipelines are not introduced. Open merge requests continue to use the same branch pipeline as other branches.
- Non-default branch impact is evaluated against the default branch. Default-branch impact is evaluated from the current push change set.
- Application release tags do not use change detection. They select one application by prefix: `web/v<semver>`, `provisioning-web/v<semver>`, or `provisioning-daemon/v<semver>`.
- Release versions accept standard stable and prerelease SemVer forms. Build metadata is rejected because `+` is not valid in a Docker tag. Unknown application prefixes and malformed versions fail rather than producing an empty successful pipeline.
- Every application container job has a mandatory dependency on its corresponding release gate. Different application branches have no cross-application `needs` relationship and may run concurrently.
- A single production dependency audit job runs when dependency manifests are affected and always runs for a valid application release tag. Container jobs declare it as an optional job dependency: absence is valid when no audit is required, but an existing failed audit blocks the build.
- A release gate is self-contained. It validates the application and all direct workspace packages needed by that application. Repeated shared-package work across concurrently affected applications is accepted in the first implementation.
- The Web release gate validates and builds the WeKnora SDK, runs Web Panda generation, Biome checks, TypeScript checking, PostgreSQL-backed Web database tests, and coverage tests, and retains the existing Web and SDK coverage artifacts and coverage extraction behavior. The Web database tests reuse the gate's PostgreSQL 18 service instead of running as a separate job.
- Web browser tests remain a separate advisory job with the Web affected-path rules. They remain `allow_failure` and are not a dependency of the Web container job.
- The Provisioning Portal release gate runs Provisioning Core Biome checks, type checking, PostgreSQL-backed tests, and build; then runs Portal Panda generation, CSS generation, Biome checks, type checking, and unit tests. No new Portal coverage policy is introduced.
- The Provisioning Daemon release gate runs Biome checks, type checking, tests, and builds for both direct workspace packages as applicable; then runs Daemon Biome checks, type checking, and unit tests. Provisioning Core tests use a real PostgreSQL 18 service.
- The existing standalone Provisioning PostgreSQL test job is removed because its behavior becomes part of both self-contained Provisioning release gates.
- The existing standalone Web application build artifact job is removed. No application `.output` or shared-package `dist` artifact is passed from a GitLab job into a Docker build.
- Every Dockerfile uses the repository root as its build context, copies manifests before source code to preserve useful layer boundaries, installs from the frozen workspace lockfile, builds direct workspace dependencies, and assembles only the application runtime it owns. The Web runtime ships the closure Nitro traces into the packaged output plus the two Drizzle migrator entrypoints copied into that traced tree, so no lockfile is bypassed and no unused package is shipped.
- The Web and Provisioning Portal images perform their SolidStart production builds inside Docker. The Provisioning Daemon image builds its workspace package dependencies but keeps Daemon source TypeScript and starts it directly through Node 26 with the `watch` command.
- Runtime stages ship only the application runtime each image owns. The Web image ships the Nitro-traced server closure (`.output/server/node_modules`), which carries the server entrypoint's dependencies, and copies the two builtin-only Drizzle migrator entrypoints (`drizzle-orm/migrator.js` and `drizzle-orm/node-postgres/migrator.js`) into that tree because only the migration command imports them. The runtime resolves both the server entrypoint and the migration command through that tree, so the image carries no separate production install. The Provisioning Portal server entrypoint has no package dependencies, so its runtime ships the packaged output alone. The Provisioning Daemon installs the production closure of its own workspace branch from the frozen lockfile.
- All runtime stages use `node:26-alpine`, own runtime files as `node:node`, and run as the `node` user. Builds use pnpm 12.5.1 explicitly. Base images remain pinned to the Node major version and a stable distribution variant rather than a patch or digest, and builds always pull the current matching base image.
- Container builds explicitly target `linux/amd64`. Multi-architecture manifests, QEMU, and ARM64 runners are not introduced.
- Each application has one container job. All branches execute the same image build command. Ordinary branches stop after a successful local build. The default branch logs into the Registry and pushes the already-built local image as both commit SHA and `latest`. An application release tag pushes the already-built image as commit SHA and the SemVer value, without updating `latest`.
- Registry names are independent subrepositories: Web, Provisioning Portal, and Provisioning Daemon do not share one tag namespace.
- The first implementation does not use cross-pipeline remote container cache and does not use `latest` as a cache interface. Dockerfile layer ordering is the only deliberate container-cache optimization.
- CI does not modify deployment environment files, connect to deployment hosts, run Compose, execute production database migrations, or deploy applications. Operators continue to update independent image references and deploy manually.
- Implementation work may create local commits but must not push branches or tags. The maintainer owns remote push and observation of the real GitLab pipeline.

## Testing Decisions

- Tests and checks defend observable delivery contracts: whether the correct application jobs are created, whether each release gate succeeds or fails, whether its container job waits for it, whether the actual Docker build completes, and whether only authorized pipelines push the expected tags. They do not test shell helper internals, YAML anchor expansion as text, Docker layer counts, or private build-stage file layout.
- The highest seam is a real GitLab branch pipeline containing a CI-configuration change. Because CI configuration affects every application, this pipeline must expose all three release gates and all three container jobs. Release gates should begin independently; each container job must begin only after its corresponding gate succeeds.
- The local pre-push seam is the set of three release-gate command sequences plus three actual Podman builds targeting `linux/amd64`. Local verification proves repository commands and Dockerfiles; it does not prove GitLab rule evaluation, Runner service behavior, Registry authentication, or push permissions.
- The Web release gate retains the existing coverage tests and artifacts as prior art. Existing Web browser tests remain the prior art for advisory browser coverage and remain non-blocking.
- The Provisioning release gates use the existing Provisioning Core PostgreSQL test suite against PostgreSQL 18. These tests remain authoritative for externally visible repository behavior and database outcomes rather than SQL implementation details.
- The Provisioning Portal and Daemon use their existing Vitest suites and TypeScript checks as prior art. Panda generation and Biome checks are release prerequisites where already supported.
- Change-selection verification must cover at least these scenarios in the real GitLab UI or CI lint simulation where available:
  - a Web-only branch change creates only the Web branch;
  - a Provisioning Portal-only change creates only the Portal branch;
  - a Provisioning Daemon-only change creates only the Daemon branch;
  - a WeKnora SDK change creates Web and Daemon branches;
  - a Provisioning Core change creates Portal and Daemon branches;
  - a root build or CI configuration change creates all three branches;
  - a documentation-only change creates no application branch;
  - a later documentation commit on a branch with an earlier Web change still creates the Web branch because comparison is against the default branch.
- Dependency-audit verification must prove that an affected dependency manifest creates one blocking audit job, unchanged dependencies do not require the job, and an application release tag runs the audit.
- Publication behavior requires an actual authorized GitLab default-branch or tag pipeline to prove Registry login and pushed tags. This implementation must not manufacture such a pipeline without maintainer action.
- Container job success is defined only as a successful image build. Starting the image, probing a health endpoint, inspecting internal files, and running a Compose smoke test are explicitly not acceptance criteria for this specification.
- Before handoff, implementation verification must run the focused application checks, TypeScript checks, tests, format/lint checks, and all three local image builds. The final report must distinguish local evidence from GitLab Runner behavior that remains for the maintainer to observe after push.

## Out of Scope

- Automatic deployment, deployment environments, SSH access, GitOps, Compose invocation, or automatic editing of deployment `.env` files.
- Production database migration orchestration or compatibility policy between independently versioned Provisioning applications.
- Changing production Compose services or image variables.
- Merge request pipelines, review apps, or temporary MR image publication.
- Container startup smoke tests, health probes, image-content assertions, or complete Compose integration tests.
- Multi-architecture images, ARM64 support, QEMU, or manifest lists.
- Remote Docker or Podman layer caches, cache Registry repositories, or reuse of `latest` as a build cache.
- A compiled or bundled Provisioning Daemon production format.
- New Provisioning Portal coverage requirements.
- Changing the current non-blocking status of Web browser tests.
- Shared-package artifact transfer, dynamic child pipelines, generated CI YAML, or a workspace dependency-graph tool.
- Pinning base images to immutable digests or adding automated base-image update tooling.
- Registry retention and cleanup policies.
- Pushing a branch, default-branch commit, or application release tag on the maintainer's behalf.

## Further Notes

- `latest` is a convenience tag controlled only by the default branch. Manual production deployment should use immutable commit-SHA image references, but deployment configuration is outside this specification.
- Application SemVer tags are independent. A release tag may publish only one application image; unaffected applications continue using their existing versions.
- CI-specific terms such as **Affected Application Set** and **release gate** are implementation vocabulary and must not be added to the product-domain glossary.
- The current repository declares pnpm 12.5.1 at the workspace root. Implementation must align executable build paths with the root declaration; documentation correction is appropriate only where it describes the modified CI/toolchain contract.
- Real GitLab validation is a maintainer-operated final acceptance step because remote push is explicitly prohibited for the implementing agent.
