import React, { useCallback, useState } from "react";
import NoticeModal from "../components/NoticeModal";

// const { notify, noticeModal } = useNotice();
// notify("success" | "warning" | "error", "Title", "Optional message");
// Render {noticeModal} once in the component's JSX.
export default function useNotice() {
  const [notice, setNotice] = useState(null);
  const notify = useCallback((type, title, message) => {
    setNotice({ type, title, message });
  }, []);
  const close = useCallback(() => setNotice(null), []);
  const noticeModal = (
    <NoticeModal
      open={!!notice}
      type={notice?.type}
      title={notice?.title}
      message={notice?.message}
      onClose={close}
    />
  );
  return { notify, noticeModal };
}
