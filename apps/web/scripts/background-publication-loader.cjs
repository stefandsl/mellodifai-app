// When a poll queues its POST behind a navigation, keep React subscribed to
// the navigation promise until the refresh itself has fresh state to publish.
module.exports = function backgroundPublicationLoader(source) {
  const branch =
    /if \(payload\.type !== (?:_routerreducertypes\.)?ACTION_RESTORE\) \{/g;
  if (source.match(branch)?.length !== 1)
    throw new Error("Next action queue changed. Check background publication.");
  return source.replace(
    branch,
    `if (
        actionQueue.pending?.payload.type === 'navigate' &&
        payload.type === 'server-action' &&
        typeof payload.actionArgs[0]?.onStudioPostStart === 'function'
    ) {
        actionQueue.wasPreempted = true;
        resolvers.resolve = (state) => require("react").startTransition(() => setState(state));
    } else $&`,
  );
};
