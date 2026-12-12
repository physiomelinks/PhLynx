# CLAUDE.md

Guidance for Claude Code in the PhLynx repository (physiomelinks/PhLynx).

## Every change has an issue

Before any code change, find or open an issue on physiomelinks/PhLynx for it, and give it a type. The changelog's
sections are built from the issue types, so an issue must never be left without one.

The organisation's issue types:

| Type | Use it for |
| :--- | :--- |
| **Bug** | An unexpected problem or behaviour |
| **Feature** | A request, idea or new functionality |
| **Improvement** | Improving an existing feature |
| **Adjustment** | Adjusting existing behaviour |
| **Documentation** | Adding to the documentation |
| **Maintenance** | Maintenance work on infrastructure (CI, tests, tooling) |

The list lives in the organisation's settings; check it with:

    gh api graphql -f query='{ organization(login: "physiomelinks") { issueTypes(first: 20) { nodes { name description } } } }'

Find an issue that already covers the change:

    gh issue list -R physiomelinks/PhLynx --search "<words>" --state open

Or open one, with its type:

    gh issue create -R physiomelinks/PhLynx --type Feature --title "<what changes>" --body "<why, and what done means>"

An existing issue with no type gets one before work starts:

    gh issue view <N> -R physiomelinks/PhLynx --json issueType
    gh issue edit <N> -R physiomelinks/PhLynx --type Bug

## One issue per pull request

Each PR fixes one issue, and its body ends with a closing line, `Fixes #<N>`, so GitHub links the two and closes
the issue when the PR merges. PRs go from the fork hsorby/phlynx to physiomelinks/PhLynx `main`:

    git push origin <branch>
    gh pr create -R physiomelinks/PhLynx --base main --head hsorby:<branch> --title "<what changes>" --body-file - <<'EOF'
    <what the PR does, and how it was tested>

    Fixes #<N>
    EOF

Check the link before asking for review:

    gh pr view <PR> -R physiomelinks/PhLynx --json closingIssuesReferences -q '.closingIssuesReferences[].number'

## Tests

    corepack yarn test:unit     # Vitest, tests/vitest
    corepack yarn test:ui       # Playwright (Python), tests/playwright; needs PHLYNX_BASE_URL pointing at a dev server
