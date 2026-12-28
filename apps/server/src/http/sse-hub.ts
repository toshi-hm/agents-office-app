import type { OfficeSnapshot, OfficeSseEvent } from '@agents-office-app/domain';

const encoder = new TextEncoder();
const eventData = (event: OfficeSseEvent) =>
  encoder.encode('data: ' + JSON.stringify(event) + '\n\n');

export const createSseHub = () => {
  const subscribers = new Set<ReadableStreamDefaultController<Uint8Array>>();
  // Include errors seen in an initial snapshot as well as broadcasts. A new subscriber may see a
  // newer snapshot than an existing one, so adding a subscriber must not forget older errors.
  const observedErrors = new Set<string>();
  const rememberErrors = (snapshot: OfficeSnapshot) => {
    for (const [id, activity] of Object.entries(snapshot.agentActivities)) {
      if (activity === 'error') observedErrors.add(id);
    }
  };
  const hasExpiredError = (snapshot: OfficeSnapshot) =>
    subscribers.size > 0 &&
    [...observedErrors].some((id) => snapshot.agentActivities[id] !== 'error');

  const publish = (event: OfficeSseEvent) => {
    if (!subscribers.size) return;
    if (event.type === 'snapshot') {
      observedErrors.clear();
      rememberErrors(event.snapshot);
    }
    const data = eventData(event);
    for (const subscriber of subscribers) {
      // Disconnect stalled clients so reconnecting can load the current snapshot.
      if ((subscriber.desiredSize ?? 0) < -256) {
        subscribers.delete(subscriber);
        subscriber.error(new Error('SSE client fell behind'));
      } else {
        subscriber.enqueue(data);
      }
    }
  };

  const events = (headers: Headers, snapshot: () => OfficeSnapshot) => {
    let controller: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(subscriber) {
        controller = subscriber;
        const initial = snapshot();
        subscriber.enqueue(eventData({ type: 'snapshot', snapshot: initial }));
        if (!subscribers.size) observedErrors.clear();
        rememberErrors(initial);
        subscribers.add(subscriber);
      },
      cancel() {
        subscribers.delete(controller);
      },
    });
    headers.set('Content-Type', 'text/event-stream; charset=utf-8');
    headers.set('Cache-Control', 'no-cache, no-transform');
    return new Response(stream, { headers });
  };

  const close = () => {
    for (const subscriber of subscribers) subscriber.close();
    subscribers.clear();
  };

  return { publish, events, close, hasSubscribers: () => subscribers.size > 0, hasExpiredError };
};
