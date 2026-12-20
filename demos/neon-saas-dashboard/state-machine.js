// Deployment Finite State Machine — auto-discovered by ARKHIM P8 Behavior Graph
window.DeployStateMachine = (function () {
  let state = "IDLE";

  function transition(nextState, eventName) {
    const prev = state;
    state = nextState;
    window.arkhimTrace?.("DeployPipeline", prev, nextState, eventName);
    return state;
  }

  function dispatch(eventName) {
    switch (state) {
      case "IDLE":
        if (eventName === "DEPLOY") return transition("VALIDATING", "DEPLOY");
        break;
      case "VALIDATING":
        if (eventName === "PASS") return transition("DEPLOYING", "PASS");
        if (eventName === "FAIL") return transition("FAILED", "FAIL");
        break;
      case "DEPLOYING":
        if (eventName === "LIVE") return transition("RUNNING", "LIVE");
        break;
      case "RUNNING":
        if (eventName === "RESET") return transition("IDLE", "RESET");
        break;
      case "FAILED":
        if (eventName === "RETRY") return transition("VALIDATING", "RETRY");
        break;
    }
    return state;
  }

  return {
    getState: () => state,
    dispatch,
  };
})();
