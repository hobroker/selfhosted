<!-- PR title must follow conventional commits, e.g. `feat(<app>): ...` or `fix(<app>): ...` — the Semantic PR check validates it. -->

### Summary

<!-- What does this PR do and why? -->

Closes #

### Type

<!-- Select ONE type that best describes this PR -->

- [ ] New app
- [ ] App update (version bump / config change)
- [ ] Bug fix
- [ ] Docs / agent instructions
- [ ] Other

### Deployment notes

<!-- Anything needed before merging? e.g. secrets added to Infisical, new host
directories, or a manual `kubectl apply` for new apps / `application.yaml`
changes. Leave blank if none. -->

### Verification

<!-- What did you run or check? Mark N/A where a check does not apply. -->

- [ ] Local CI checks: `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run generate -- --check`
- [ ] `scripts/helm-validate.sh` for app manifest changes
- [ ] Verified on the cluster / rollout healthy
