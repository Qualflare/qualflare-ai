// OpenCode TUI plugin: asks the server part for a reminder after each execution and shows it as a toast.
import { QualflareRpc } from './rpc.mjs';

export default {
  id: 'qualflare.tui',
  setup(context) {
    const off = context.data.on('session.execution.succeeded', async (event) => {
      try {
        const sessionID = event?.data?.sessionID;
        if (!sessionID) return;
        const location = event.location ?? context.data.session.get(sessionID)?.location;
        const { message } = await context.client.rpc(QualflareRpc).reminder({ sessionID }, location ? { location } : undefined);
        if (message) context.ui.toast.show({ message, variant: 'info', sessionID });
      } catch {}
    });
    return off;
  },
};
