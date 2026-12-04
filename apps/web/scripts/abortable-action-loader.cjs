// Next 16.4.6 creates the action POST inside the router. A sole AbortSignal
// is a client transport option for a zero-argument action. Keep it out of RSC
// serialization and let fetch rejection advance the normal router queue.
module.exports = function abortableActionLoader(source) {
  const args = "const { actionId, actionArgs } = action;";
  const post = "method: 'POST',";
  const fetchCall =
    /res = await (?:fetch|\(0, _fetch\.fetch\))\(state\.canonicalUrl, \{/g;
  if (
    source.split(args).length !== 2 ||
    source.split(post).length !== 2 ||
    source.match(fetchCall)?.length !== 1
  ) {
    throw new Error(
      "Next Server Action transport changed. Check abort handling before upgrading.",
    );
  }
  return source
    .replace(
      fetchCall,
      "signal?.onStudioPostStart?.(state.canonicalUrl);\n        $&",
    )
    .replace(
      args,
      `const { actionId } = action;
    const signal = action.actionArgs.length === 1 && action.actionArgs[0] instanceof AbortSignal
        ? action.actionArgs[0] : undefined;
    const actionArgs = signal ? [] : action.actionArgs;`,
    )
    .replace(
      post,
      `${post}
            signal,`,
    );
};
