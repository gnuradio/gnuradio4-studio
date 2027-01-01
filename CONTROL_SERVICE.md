# Studio controls and Control Plane behavior

Parameter targets share one channel per execution and submitted node in each Studio renderer. The built-in panel and inspector, variable propagation, legacy extensions, named editors and dashboards call the same settings path. Separate popout renderers use the same path and observe current values through runtime reads. They each own a queue.

```mermaid
sequenceDiagram
  participant W as Control or inspector
  participant S as Studio settings channel
  participant P as Control Plane
  participant D as Native block
  W->>S: Request value or ordered patch
  S->>P: Conditional POST for execution
  P->>D: Validate and stage while session is reserved
  P-->>S: Accepted or refused
  S-->>W: Pending, accepted, unconfirmed or error
  D->>D: Apply at a runtime work call
  S->>P: Read current settings
  P-->>S: Observed value
  S-->>W: Effective readback
```

## Editing rules

- Each write is scoped by server, session, execution, node and submitted identity. Studio validates reflection and clones the patch before queuing. The runtime validates against its actual type and limits. Scalars and collections retain JSON shape. Signed and unsigned 64-bit values travel as decimal strings. An ambiguous reflected type such as `int` uses the union of native ranges until the runtime checks signedness.
- A normal `write` or inspector patch is ordered. The channel serializes complete patches per block. Only consecutive queued samples from the same single-field gesture are superseded. Ordered writes are never coalesced. A channel admits one active operation and eleven waiting commands. Two additional positions are reserved for terminal writes. At the limit the caller receives QuotaExceededError and the affected fields report a busy error. Wait for capacity and issue a new command explicitly. `finish(value)` provides the terminal value. Await it and surface its failure. Staging an intermediate value already sent may still succeed.
- State carries the latest requested, staged and observed values. A successful response means accepted into staging. An observed match clears unconfirmed. The actual block can apply later, reject at apply time, normalize values or be overwritten. Readback is an observation at an instant. In-flight readbacks superseded by a completed write cannot replace newer state. A refusal reports an error and does not retry the patch. A later request can recover.
- Observers use shared readback and visible polling. Lost session or missing data marks state stale. Reconnect refreshes the current block. Stop, disposal and execution replacement invalidate handles and cancel outstanding browser work. An already delivered old-execution mutation can finish on its own execution.

## Conditional transport

Use the existing settings route with `?mode=conditional&execution_id=<current id>`. Keep the JSON body unchanged. An older server rejects the unknown mode. There is no automatic unconditional retry. Both native HTTP and the embedded adapter parse the same mode. Missing token returns 400, a stopped session or a mismatched token returns 409. Older staged and immediate clients keep their unconditional semantics.

The SessionService acquires the lifecycle lock, observes the run, checks the identity and reserves that session during the runtime method that looks up the block and stages the patch. Start, stop, restart and removal wait on the reservation for that session. The reservation releases on success or exception. Other sessions can operate while the runtime stages the patch. This closes the gap between reading the execution ID and using the block pointer. It needs no change to GR4 Core.

A conditional success includes the execution ID captured under the reservation. Studio verifies the execution on first use, checks each receipt against the expected execution, session, node, acceptance and staging method, and rechecks local lifetime after transport. If a conditional server omits the ID, Studio verifies the session again. Effective readback still checks session identity.

## Multiple clients and variables

Independent clients use runtime readback and can overwrite each other within the same execution. There is no cross-client compare-and-set or global gesture ordering. The delayed-request test captures an old conditional URI, restarts the same session, delivers the held write, checks 409 and reads the replacement unchanged. A separate native case exercises the same boundary with the real HTTP route and checks the mutation call count.

Graph variable controls resolve to the graph owner. An in-run change alters an execution-local override, re-evaluates the graph and submits affected block patches through the same service. Outside the run the graph value can be saved. Detached windows send execution-scoped commands to the owner and observe its resolved values. The variable value is independent of individual block acceptance. Multi-block propagation can fail partially and cannot serve as a transaction.
