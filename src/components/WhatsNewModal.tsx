import React from "react";
import { Sparkles } from "lucide-react";
import { Modal } from "./Modal";
import { MarkdownView } from "./MarkdownView";

export const WhatsNewModal: React.FC<{
  open: boolean;
  version: string;
  notes: string;
  onClose: () => void;
}> = ({ open, version, notes, onClose }) => {
  return (
    <Modal
      open={open}
      title={`ما الجديد في الإصدار v${version} ✨`}
      subtitle="ملخص أحدث التحسينات والمزايا المضافة"
      onClose={onClose}
      widthClass="max-w-xl"
    >
      <div className="space-y-4">
        <div className="elevated rounded-xl p-4 max-h-[50vh] overflow-y-auto">
          <MarkdownView
            content={
              notes.trim() ||
              `### أبرز تحسينات الإصدار v${version}\n- محدّث تلقائي أصلي بـ Rust بدون أي نافذة طرفية.\n- حفظ حالة المنظم الذكي عند التنقل + نافذة تأكيد قبل التنفيذ.\n- لوحة أوامر سريعة \`Ctrl+K\` + شريط جانبي قابل للطي + دعم الإنجليزية.\n- صفحة تفاصيل العميل وبطاقة الهوية البصرية وتصدير حزمة تسليم ZIP.\n- مهام ومواعيد تسليم بالتقويم + متتبع وقت العمل.`
            }
          />
        </div>
        <div className="flex justify-end">
          <button onClick={onClose} className="btn-primary">
            <Sparkles className="w-4 h-4" />
            رائع، لنبدأ!
          </button>
        </div>
      </div>
    </Modal>
  );
};
