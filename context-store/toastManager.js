import React, {
  createContext,
  useContext,
  useReducer,
  useCallback,
  useMemo,
} from 'react';

const ToastStateContext = createContext();
const ToastActionsContext = createContext();

const KIND_BY_TYPE = {
  confirmTx: 'payment',
  clipboard: 'clipboard',
  error: 'error',
};

const HOLD_MS = { payment: 4000, clipboard: 2000, success: 3000, error: 4000 };
const ERROR_MAX_HOLD_MS = 6000;

// Legacy `duration` / `position` from callers are dropped on purpose.
export const normalizeToast = (spec, id) => {
  const input =
    typeof spec === 'string' ? { type: 'success', title: spec } : spec || {};
  const { duration, position, type, ...rest } = input;
  return { ...rest, id, kind: KIND_BY_TYPE[type] || 'success' };
};

export const holdFor = (toast, lineCount = 1) => {
  if (toast.kind !== 'error') return HOLD_MS[toast.kind] ?? HOLD_MS.success;
  return Math.min(
    HOLD_MS.error + 1000 * Math.max(0, lineCount - 1),
    ERROR_MAX_HOLD_MS,
  );
};

const isDuplicate = (a, b) => a.kind === b.kind && a.title === b.title;

export const toastReducer = (state, action) => {
  switch (action.type) {
    case 'SHOW': {
      const { toast } = action;
      const { current, pending } = state;
      if (!current) return { current: toast, pending };
      // Non-payment never replaces a visible payment card; it waits.
      if (current.kind === 'payment' && toast.kind !== 'payment') {
        if (pending.some(p => isDuplicate(p, toast))) return state;
        return { current, pending: [...pending, toast] };
      }
      return { current: toast, pending };
    }
    case 'HIDE':
      if (!state.current || state.current.id !== action.id) return state;
      if (state.current.exiting) return state;
      return { ...state, current: { ...state.current, exiting: true } };
    case 'REMOVE': {
      if (!state.current || state.current.id !== action.id) return state;
      const [next = null, ...rest] = state.pending;
      return { current: next, pending: rest };
    }
    default:
      return state;
  }
};

const initialState = { current: null, pending: [] };

export const ToastProvider = ({ children }) => {
  const [state, dispatch] = useReducer(toastReducer, initialState);

  const showToast = useCallback(spec => {
    const id = Date.now() + Math.random();
    dispatch({ type: 'SHOW', toast: normalizeToast(spec, id) });
    return id;
  }, []);

  const hideToast = useCallback(id => dispatch({ type: 'HIDE', id }), []);
  // Called only by the host after its exit animation.
  const removeToast = useCallback(id => dispatch({ type: 'REMOVE', id }), []);

  const actionsValue = useMemo(
    () => ({ showToast, hideToast, removeToast }),
    [showToast, hideToast, removeToast],
  );
  const stateValue = useMemo(
    () => ({ current: state.current }),
    [state.current],
  );

  return (
    <ToastActionsContext.Provider value={actionsValue}>
      <ToastStateContext.Provider value={stateValue}>
        {children}
      </ToastStateContext.Provider>
    </ToastActionsContext.Provider>
  );
};

export const useToast = () => {
  const stateContext = useContext(ToastStateContext);
  const actionsContext = useContext(ToastActionsContext);
  if (!stateContext || !actionsContext) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return { ...stateContext, ...actionsContext };
};

export const useToastActions = () => {
  const context = useContext(ToastActionsContext);
  if (!context) {
    throw new Error('useToastActions must be used within a ToastProvider');
  }
  return context;
};
