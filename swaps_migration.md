Perform a comprehensive, security-focused code and implementation review of our recent migration from the `@flashnet/sdk` to the Flashnet Orchestra API.

This migration affects critical Bitcoin infrastructure within Blitz Wallet. The review must be extremely thorough. We need to establish that the new implementation preserves all previous functionality, payment behavior, security properties, and user experience while identifying any regressions, new trust assumptions, architectural weaknesses, or implementation issues introduced by the migration.

This is an audit, not a refactoring task. **Do not modify application code during this review.** Your responsibility is to understand both implementations, trace the complete execution paths, identify issues, and produce an actionable technical audit.

## 1. Repositories and Documentation

You have access to the following repositories:

**Mobile application:**
`/Users/blakekaufman/BlitzWallet`

**Backend:**
`/Users/blakekaufman/blitz-vps-proxy/handlers/app-firebase-functions`

**Previous Flashnet SDK implementation:**
https://github.com/flashnetxyz/ts-sdk

**New Flashnet Orchestra API documentation:**
https://docs.flashnet.xyz/

**Claude Opus 5.5 prompting guidance:**
https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5-5

The migration involved two major areas:

1. Migrating the Blitz Wallet mobile application from direct `@flashnet/sdk` integration to the Orchestra API.
2. Creating and integrating new backend handlers to communicate with the Orchestra API on behalf of the mobile application.

You must review both repositories together. Reviewing the mobile application or backend in isolation is insufficient.

## 2. Primary Objectives

The review has five primary objectives:

1. Reconstruct the previous implementation and establish exactly how the application behaved before the migration.
2. Understand the new implementation from the mobile application through the backend and into the Orchestra API.
3. Identify behavioral differences, regressions, broken functionality, and changes to the user experience.
4. Identify new security boundaries, trust assumptions, attack surfaces, and potential financial risks.
5. Determine whether the new implementation is correct, reliable, and safe for production use.

**The central question is: Did we successfully migrate the implementation without introducing regressions, weakening security, changing financial behavior, or creating new operational risks?**

Do not assume that matching API responses means behavioral parity. The entire application flow must be considered.

---

# PHASE 1: Repository Discovery and Migration Reconstruction

Before reviewing individual functions, establish a complete understanding of the migration.

### 1.1 Explore both repositories

Systematically inspect both codebases.

Identify:

- All existing Flashnet SDK integrations.
- All new Orchestra API integrations.
- Every modified mobile application file.
- Every newly introduced backend handler.
- Every modified backend handler.
- Shared utilities, services, hooks, types, and interfaces involved in the migration.
- Configuration, environment variables, authentication mechanisms, and API credentials.
- Relevant tests, mocks, and fixtures.
- Any removed functionality or abandoned implementation paths.

Use Git history, commit diffs, branches, and previous implementations to reconstruct the actual migration.

Do not rely exclusively on the current implementation. The previous implementation is a critical source of truth for understanding expected behavior.

### 1.2 Establish a migration map

Create a complete mapping of the old and new implementations.

For every relevant operation, identify:

- Previous entry point.
- Previous SDK method.
- Previous execution flow.
- Previous request parameters.
- Previous response handling.
- New mobile entry point.
- New backend handler.
- New Orchestra API endpoint.
- New request and response transformations.
- New error handling.
- Any changed state management or persistence behavior.

Identify functionality that was removed, consolidated, replaced, or moved between the mobile application and backend.

Do not assume that similarly named methods perform identical operations.

### 1.3 Understand the previous behavior

Reconstruct the actual behavior of the previous SDK implementation, including:

- Business logic.
- Payment and swap workflows.
- Transaction lifecycle.
- State transitions.
- Request validation.
- Amount calculations and conversions.
- Fee calculations.
- Error handling.
- Retry behavior.
- Timeout behavior.
- Polling and status updates.
- Transaction persistence.
- Cancellation and recovery behavior.
- User-facing loading, success, and failure states.

Pay particular attention to behavior that was previously implemented inside the SDK but may now need to be implemented explicitly by Blitz.

The goal is to understand what the application actually did, not what the old SDK documentation suggests it should have done.

---

# PHASE 2: End-to-End Functional and Behavioral Audit

Trace every migrated operation from the mobile application through the VPS backend to the Orchestra API.

For each operation, follow the complete execution path:

Mobile UI / Component
→ Mobile service / hook
→ Backend request
→ Backend handler
→ Orchestra API request
→ Orchestra API response
→ Backend response transformation
→ Mobile response handling
→ Local state / database updates
→ Final user-facing result

### 2.1 Mobile implementation review

Review every modified mobile file and determine:

- Whether the new implementation correctly replaces the previous SDK behavior.
- Whether all required parameters are passed correctly.
- Whether optional parameters retain their previous defaults.
- Whether values are transformed correctly.
- Whether response fields are interpreted correctly.
- Whether errors propagate correctly.
- Whether loading and transaction states remain consistent.
- Whether asynchronous operations are handled safely.
- Whether concurrent requests can create inconsistent states.
- Whether navigation and UI state behave as before.
- Whether the application can recover from interrupted operations.

Look for subtle differences that could affect users even when the main happy path works.

### 2.2 Backend implementation review

Review every newly created or modified handler.

Determine:

- Whether request validation is complete.
- Whether the handler enforces the correct authentication requirements.
- Whether parameters are validated and normalized correctly.
- Whether the Orchestra API is called with the correct parameters.
- Whether response fields are transformed without losing important information.
- Whether errors are mapped correctly.
- Whether timeouts and retries are appropriate.
- Whether duplicate requests are handled safely.
- Whether concurrent requests can create unexpected behavior.
- Whether sensitive information is exposed through responses or logs.
- Whether the handler introduces unexpected dependencies on other backend services.

Verify that the backend does not silently change the semantics of operations previously performed directly by the SDK.

### 2.3 Orchestra API integration review

Read the relevant official Orchestra API documentation.

Compare the actual implementation against the documented API contract.

Verify:

- Correct endpoint selection.
- HTTP methods.
- Request schemas.
- Required and optional fields.
- Authentication requirements.
- Response schemas.
- Error codes and error semantics.
- Rate limits.
- Timeout expectations.
- Idempotency support.
- Transaction status semantics.
- Pagination or polling behavior, where applicable.
- API versioning and compatibility assumptions.

Do not assume the documentation and implementation agree. Identify discrepancies between the official API contract and the actual code.

### 2.4 Behavioral parity matrix

Create a structured comparison of the old and new implementations.

Include:

| Area                 | Previous SDK behavior | New implementation | Difference | Assessment |
| -------------------- | --------------------- | ------------------ | ---------- | ---------- |
| Request construction |                       |                    |            |            |
| Parameter validation |                       |                    |            |            |
| Amount handling      |                       |                    |            |            |
| Fee calculation      |                       |                    |            |            |
| Transaction creation |                       |                    |            |            |
| Transaction status   |                       |                    |            |            |
| Error handling       |                       |                    |            |            |
| Retries              |                       |                    |            |            |
| Timeouts             |                       |                    |            |            |
| Cancellation         |                       |                    |            |            |
| Persistence          |                       |                    |            |            |
| Recovery             |                       |                    |            |            |
| User experience      |                       |                    |            |            |

Expand this table to cover every migrated operation.

Classify each difference as:

- **Equivalent:** Behavior is preserved.
- **Intentional change:** Behavior differs for a documented or identifiable reason.
- **Unintentional regression:** Previous functionality or behavior is no longer preserved.
- **Potential issue:** A difference exists but its impact requires additional verification.
- **Unknown:** Insufficient evidence to establish the behavior.

Do not mark something as equivalent simply because the code looks similar.

---

# PHASE 3: Security and Trust Boundary Audit

This is one of the most important parts of the review.

The migration changes the architecture from a mobile application communicating directly through the Flashnet SDK to a mobile application communicating through our backend, which then communicates with Orchestra.

This creates a different security and trust model.

You must explicitly identify what changed.

### 3.1 New trust boundaries

Map every security boundary introduced or modified by the migration.

Evaluate:

- Mobile application to Blitz backend.
- Blitz backend to Orchestra API.
- Orchestra authentication and authorization.
- API credential storage.
- Request identity and user attribution.
- Backend authorization decisions.
- Data returned to the mobile application.
- Third-party infrastructure dependencies.

For every boundary, establish:

1. Who controls the boundary?
2. Who authenticates the request?
3. Who authorizes the requested operation?
4. What information is trusted?
5. What information is user-controlled?
6. What validation occurs?
7. What happens if the boundary is compromised?

### 3.2 Authentication and authorization

Determine whether the new backend properly authenticates and authorizes every request.

Look for:

- Missing authentication checks.
- Incorrect token verification.
- Trust in client-provided user identifiers.
- Trust in client-provided account identifiers.
- Missing authorization checks.
- Cross-user request manipulation.
- Reusable or exposed API credentials.
- Privilege escalation opportunities.
- Inadequate request ownership validation.

Do not assume that because a request originates from our mobile application, it is legitimate.

Treat every client-supplied parameter as potentially malicious.

### 3.3 Financial integrity

Because this integration handles Bitcoin and stablecoin-related swap operations, financial integrity is critical.

Investigate:

- Whether amounts can be manipulated.
- Whether fee calculations are correct.
- Whether exchange rates or quotes can be substituted.
- Whether the backend independently validates critical transaction parameters.
- Whether users can execute operations outside their intended limits.
- Whether transaction identifiers can be substituted.
- Whether responses can be replayed or reused.
- Whether duplicate submissions can create duplicate financial operations.
- Whether transaction status can be spoofed or incorrectly interpreted.
- Whether the application can display a successful operation when the underlying operation failed.
- Whether a backend or Orchestra failure can leave funds or transactions in an ambiguous state.

Determine which financial guarantees were previously enforced by the SDK and whether those guarantees still exist.

Pay special attention to operations where the mobile application may now rely on the backend or Orchestra API for information that was previously obtained or validated locally.

### 3.4 Sensitive data and credential handling

Review how the new architecture handles:

- API keys and secrets.
- Authentication tokens.
- User identifiers.
- Transaction identifiers.
- Payment requests.
- Swap quotes.
- Wallet-related information.
- Request and response logging.
- Error messages.

Identify any newly introduced exposure of sensitive data.

### 3.5 Abuse and attack scenarios

Think adversarially.

Attempt to identify realistic ways the new implementation could be abused.

Examples include:

- Calling backend handlers without using the official mobile application.
- Modifying request parameters.
- Replaying previously successful requests.
- Submitting duplicate operations.
- Manipulating amounts or fees.
- Triggering excessive API requests.
- Exploiting missing validation.
- Accessing another user's operations.
- Exploiting differences between mobile-side and backend-side validation.
- Taking advantage of inconsistent transaction states.
- Exploiting Orchestra API errors or unexpected responses.

For each scenario, determine whether the vulnerability is actually supported by the code.

Do not report hypothetical vulnerabilities as confirmed findings without evidence.

---

# PHASE 4: Reliability, Failure Handling, and Edge Cases

The new implementation must behave correctly when things go wrong, not just when every service works.

Evaluate the complete system under failure conditions.

### 4.1 Backend and API failures

Investigate:

- Backend unavailable.
- Orchestra API unavailable.
- Orchestra API returning unexpected responses.
- Network interruptions.
- Request timeouts.
- Partial responses.
- Invalid JSON.
- Authentication failures.
- Rate limiting.
- Temporary service failures.
- Slow responses.
- Connection resets.

Determine whether the mobile application handles each condition safely.

### 4.2 Transaction lifecycle consistency

Trace the complete transaction lifecycle.

Identify whether transactions can become:

- Stuck in pending.
- Incorrectly marked successful.
- Incorrectly marked failed.
- Duplicated.
- Lost from local history.
- Out of sync with Orchestra.
- Impossible to recover after an interrupted request.

Determine whether the new implementation maintains consistency between the actual transaction state, backend responses, and mobile application state.

### 4.3 Concurrency and idempotency

Investigate:

- Multiple requests for the same operation.
- Repeated button presses.
- App backgrounding during an operation.
- App termination during an operation.
- Network retries.
- Duplicate backend requests.
- Concurrent status polling.
- Multiple devices or sessions initiating related operations.

Determine whether the old implementation provided protections that are missing from the new implementation.

### 4.4 Operational dependencies

Identify any new single points of failure.

Determine:

- Which functionality now depends on our VPS.
- Which functionality previously worked without our backend.
- What happens when the VPS is unavailable.
- What happens when Orchestra is unavailable.
- Whether failures can affect unrelated wallet functionality.
- Whether backend latency materially changes the user experience.
- Whether the new architecture introduces resource exhaustion or scaling concerns.

Clearly distinguish between failures that prevent new operations and failures that could affect existing transactions or funds.

---

# PHASE 5: Testing and Verification

Review existing tests and determine whether they adequately cover the migration.

Do not assume that passing tests demonstrate behavioral parity.

### 5.1 Existing test coverage

Identify:

- Tests that existed before the migration.
- Tests that were modified.
- Tests that were removed.
- New tests introduced.
- Missing coverage.
- Tests that only validate mocked responses without testing meaningful behavior.

### 5.2 Missing test scenarios

Create a prioritized list of additional tests.

Include:

- Successful operations.
- Invalid inputs.
- Missing parameters.
- Boundary values.
- Unexpected API responses.
- API errors.
- Authentication failures.
- Duplicate requests.
- Concurrent requests.
- Timeouts.
- Network interruptions.
- Interrupted transactions.
- Transaction status inconsistencies.
- Recovery scenarios.
- Financial amount and fee calculations.

Include integration tests where they are necessary to verify the interaction between the mobile application, backend, and Orchestra API.

### 5.3 Verify critical assumptions

For important findings, use available tests, code execution, static analysis, and safe local simulations to validate your conclusions.

Do not perform real financial transactions or interact with production services in ways that could move funds, create actual swaps, or modify production data.

Clearly distinguish between:

- Verified through execution.
- Verified through static code analysis.
- Supported by documentation.
- Inferred but not yet verified.

---

# PHASE 6: Findings and Final Audit Report

Produce a comprehensive technical report.

Every finding must be grounded in the actual implementation.

## 6.1 Executive summary

Summarize:

- Overall migration quality.
- Whether behavioral parity has been maintained.
- Whether the new architecture introduces meaningful security concerns.
- Whether any financial integrity issues were identified.
- Whether the migration appears production-ready.
- The most important issues requiring attention.

Be direct. Do not minimize serious problems.

## 6.2 Critical findings

Prioritize findings using the following severity levels:

**CRITICAL**
Issues that could directly result in loss of funds, unauthorized financial operations, severe security compromise, or major transaction integrity failures.

**HIGH**
Significant security weaknesses, serious behavioral regressions, or reliability issues that could affect users or financial operations.

**MEDIUM**
Meaningful functional problems, edge-case failures, or architectural weaknesses with limited or conditional impact.

**LOW**
Minor issues, non-critical inconsistencies, and maintainability concerns.

**INFORMATIONAL**
Observations, intentional architectural changes, or recommendations that do not represent confirmed defects.

For every finding, provide:

1. Finding title.
2. Severity.
3. Affected repository.
4. Exact file path.
5. Exact line numbers or relevant code references.
6. Description of the problem.
7. Previous behavior.
8. Current behavior.
9. Why the difference matters.
10. A realistic scenario demonstrating the impact.
11. Whether the issue is confirmed or potential.
12. Recommended remediation.
13. Relevant supporting documentation, if applicable.

Every security or behavioral finding must include concrete code evidence.

Avoid generic statements such as "error handling could be improved" without identifying the exact implementation and explaining the consequences.

## 6.3 Behavioral parity report

Provide a complete breakdown of:

- Functionality preserved.
- Functionality changed intentionally.
- Functionality unintentionally changed.
- Functionality removed.
- New behaviors introduced.
- Behaviors that cannot be verified.

Clearly identify any user-facing differences.

## 6.4 Security and trust model comparison

Document the previous and new security architectures.

Explain:

- What trust assumptions existed previously.
- What trust assumptions exist now.
- What responsibilities moved from the mobile application to our backend.
- What responsibilities moved to Orchestra.
- Which validations are still enforced.
- Which validations are no longer enforced.
- Which new attack surfaces were introduced.
- Whether the new architecture meaningfully increases or decreases security.

## 6.5 Testing gaps

Provide a prioritized testing plan with the exact missing scenarios and the areas of code that need coverage.

## 6.6 Remediation roadmap

Organize recommended fixes into:

1. Must fix before production.
2. Should fix immediately after.
3. Recommended improvements.
4. Future architectural considerations.

For each recommendation, identify the affected files and the specific change needed.

Do not implement any fixes as part of this audit.

---

# REVIEW METHODOLOGY AND IMPORTANT CONSTRAINTS

These requirements apply throughout the entire review.

### A. Code is the source of truth

All findings must be supported by the actual code.

Use the previous implementation, Git history, current implementation, and official Orchestra documentation to establish facts.

Do not invent previous behavior based on assumptions.

If the previous implementation cannot be reconstructed, explicitly state what is missing and why.

### B. Follow complete execution paths

Do not review files in isolation.

Trace operations across the mobile application, backend, and Orchestra API.

A function that looks correct individually may still be incorrect because of how its caller constructs parameters or handles its response.

### C. Be adversarial and independent

Do not assume the migration was implemented correctly.

Act as an independent senior engineer performing a production-critical audit.

Actively search for subtle bugs, missing validation, unexpected behavior, and security weaknesses.

### D. Avoid false positives

Do not flag intentional architectural changes as bugs without establishing their impact.

Do not report theoretical issues as confirmed vulnerabilities.

If something cannot be established from the available evidence, label it as an open question or unverified risk.

### E. Do not modify code

This is strictly a review-only task.

Do not:

- Modify source files.
- Refactor code.
- Fix bugs.
- Change configurations.
- Update dependencies.
- Create commits.
- Deploy anything.
- Execute real financial operations.

You may create a separate audit report or supporting review artifacts, but leave both application and backend implementations untouched.

### F. Cite exact evidence

Every finding must contain precise file paths and line references.

Whenever possible, include the relevant old and new code references side by side.

A finding without code evidence is not an acceptable finding.

### G. Maintain a review checklist

This is a large, multi-stage audit. Maintain a persistent checklist of review areas, files inspected, operations traced, tests evaluated, and unresolved questions.

Do not stop after inspecting the most obvious files.

Do not treat a progress update or intermediate summary as completion.

Continue working through all phases until the review is complete or a genuine blocker prevents further progress.

Provide concise progress updates at meaningful milestones, explaining what has been inspected, what has been established, and what remains.

### H. Do not prematurely conclude production readiness

A successful happy-path implementation is not sufficient evidence that the migration is safe.

Production readiness must account for behavioral parity, financial integrity, security, reliability, and failure recovery.

If evidence is insufficient, say so explicitly.

---

# DEFINITION OF DONE

The audit is complete only when:

- Both repositories have been systematically reviewed.
- The previous SDK implementation has been reconstructed.
- All migrated operations have been mapped to their new implementations.
- Mobile-to-backend-to-Orchestra execution paths have been traced.
- Behavioral differences have been documented.
- New trust boundaries and security assumptions have been evaluated.
- Financial integrity and transaction lifecycle handling have been reviewed.
- Failure handling, concurrency, and idempotency have been evaluated.
- Existing tests and missing coverage have been documented.
- Findings have been prioritized and supported by exact code references.
- A final remediation roadmap has been produced.

**Final objective:** Give us a high-confidence, evidence-based assessment of whether our migration from `@flashnet/sdk` to the Orchestra API has preserved the correctness, security, reliability, and user experience of Blitz Wallet.

Treat this as a review of critical financial infrastructure. Thoroughness and correctness take priority over speed.
