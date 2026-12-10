# Releasing

Pushing a version tag publishes the npm packages, the Python package, a GitHub release and the documentation. GitHub does it, without any stored passwords or tokens.

## Every release

1. On `main`, with CI green:
   ```sh
   pnpm run version        # new version numbers and changelogs
   pnpm check && pnpm roundtrip
   ```
2. Read the changelogs. Commit everything as `release: v0.1.0` and push it.
3. When CI is green again, tag that commit:
   ```sh
   git tag v0.1.0 && git push origin v0.1.0
   ```
4. Watch the Release and Docs workflows. If one step fails, fix the cause and re-run the failed jobs. What’s already published is skipped.

A version can’t be changed once it’s published. If something is wrong, release the next one.

## Before the first release

Do this once. The npm steps have to be followed by the release within two days, or npm forgets them.

1. **Open questions.** Check the sign of the head-pose angles with the recorded clip ([face.md](face.md#conventions)), and the university’s rules for publishing software.
2. **GitHub**, in the repository’s settings:
   - Pages: set the source to GitHub Actions. Then run the “Docs and demo” workflow by hand. It puts the docs online, and the demo study at `/demo/`.
   - Security: turn on private vulnerability reporting. [SECURITY.md](../SECURITY.md) relies on it.
   - Environments: create `release` and require your own review, so nothing gets published without your OK.
3. **npm.** Create the free organisation `mmstudykit` on npmjs.com. npm can only trust a workflow for packages that exist, so publish them by hand once, as version 0.0.0. Then let the release workflow publish from now on:
   ```sh
   npm login
   pnpm build:packages && pnpm -r --filter './packages/*' publish --access public
   for name in core sensors face react jspsych; do
     npm trust github @mmstudykit/$name --file release.yml \
       --repo talhanayyar98/multimodal-study-kit --env release --allow-publish
   done
   ```
4. **PyPI.** Under “Publishing” in your account, add a pending publisher: project `mmstudykit`, owner `talhanayyar98`, repository `multimodal-study-kit`, workflow `release.yml`, environment `release`.
5. **A DOI (optional).** Turn the repository on at [zenodo.org](https://zenodo.org/account/settings/github/). Zenodo then archives every release, and gives it a DOI that papers can cite. Add it to `CITATION.cff`.
6. Remove the notices that say the packages aren’t published. Find them with `git grep "not published yet"`. In [the notebook](../notebooks/analyse-a-recording.ipynb), install the release from PyPI instead of from GitHub: `%pip install --quiet mmstudykit`.
7. Do the release, above.
