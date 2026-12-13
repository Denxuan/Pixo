import CopyButton from "@plugins/devtools/ui/components/CopyButton";
import Field from "@plugins/devtools/ui/components/Field";
import Panel from "@plugins/devtools/ui/components/Panel";
import {
  BCRYPT_ROUNDS,
  hashPassword,
  isBcryptRounds,
  verifyPassword,
  type BcryptFailure,
  type BcryptRounds,
  type BcryptHashResult,
  type BcryptVerifyResult,
} from "@plugins/devtools/ui/bcrypt";
import { mono } from "@plugins/devtools/ui/mono";

type Action = "hash" | "verify";
type Outcome = BcryptHashResult | BcryptVerifyResult;

export default function BcryptTool() {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [action, setAction] = useState<Action>("hash");
  const [password, setPassword] = useState("");
  const [rounds, setRounds] = useState<BcryptRounds>(10);
  const [hash, setHash] = useState("");
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const request = useRef(0);

  function reset() {
    request.current += 1;
    setPending(false);
    setOutcome(null);
  }

  async function run() {
    const id = ++request.current;
    setPending(true);
    setOutcome(null);
    const next = action === "hash" ? await hashPassword(password, rounds) : await verifyPassword(password, hash);
    if (id !== request.current) return;
    setOutcome(next);
    setPending(false);
  }

  const hashed = outcome?.ok ? outcome : null;
  const failure = outcome && !outcome.ok ? outcome.code : null;

  return (
    <div className="flex max-w-3xl flex-col gap-4 pb-4">
      <Panel>
        <div className="flex flex-col gap-4">
          <Field label={t("zdx.label.devtools.bcrypt.action")}>
            <Segmented
              value={action}
              aria-label={t("zdx.label.devtools.bcrypt.action")}
              options={[
                { label: t("zdx.label.devtools.bcrypt.hash"), value: "hash" },
                { label: t("zdx.label.devtools.bcrypt.verify"), value: "verify" },
              ]}
              onChange={(value) => {
                if (value === "hash" || value === "verify") {
                  setAction(value);
                  reset();
                }
              }}
            />
          </Field>
          <Field label={t("zdx.label.devtools.bcrypt.password")}>
            <Input.Password
              value={password}
              autoComplete="off"
              style={mono}
              placeholder={t("zdx.placeholder.devtools.bcrypt.password")}
              aria-label={t("zdx.label.devtools.bcrypt.password")}
              onChange={(event) => {
                setPassword(event.target.value);
                reset();
              }}
            />
          </Field>
          {action === "hash" ? (
            <Field label={t("zdx.label.devtools.bcrypt.rounds")}>
              <Segmented
                value={rounds}
                aria-label={t("zdx.label.devtools.bcrypt.rounds")}
                options={BCRYPT_ROUNDS.map((item) => ({ label: String(item), value: item }))}
                onChange={(value) => {
                  const next = typeof value === "number" ? value : Number(value);
                  if (isBcryptRounds(next)) {
                    setRounds(next);
                    reset();
                  }
                }}
              />
            </Field>
          ) : (
            <Field label={t("zdx.label.devtools.bcrypt.digest")}>
              <Input.TextArea
                value={hash}
                rows={3}
                spellCheck={false}
                style={mono}
                placeholder={t("zdx.placeholder.devtools.bcrypt.hash")}
                aria-label={t("zdx.label.devtools.bcrypt.digest")}
                onChange={(event) => {
                  setHash(event.target.value);
                  reset();
                }}
              />
            </Field>
          )}
          <div>
            <Button type="primary" loading={pending} onClick={() => void run()}>
              {t(action === "hash" ? "zdx.label.devtools.generate" : "zdx.label.devtools.bcrypt.verify")}
            </Button>
          </div>
          <Typography.Text type="secondary">{t("zdx.text.devtools.bcrypt.hint")}</Typography.Text>
        </div>
      </Panel>
      <Panel>
        <div className="flex flex-col gap-3">
          {!outcome && !pending && (
            <Typography.Text type="secondary">
              {t(action === "hash" ? "zdx.text.devtools.bcrypt.emptyHash" : "zdx.text.devtools.bcrypt.emptyVerify")}
            </Typography.Text>
          )}
          {pending && <Typography.Text type="secondary">{t("zdx.text.devtools.bcrypt.working")}</Typography.Text>}
          {failure && <Alert type={failure === "invalid" || failure === "failed" ? "error" : "warning"} showIcon message={t(FAILURE[failure])} />}
          {hashed?.ok && hashed.truncated && <Alert type="warning" showIcon message={t("zdx.text.devtools.bcrypt.truncated")} />}
          {hashed && "hash" in hashed && (
            <div className="rounded-xl border border-solid px-3 py-2" style={{ borderColor: token.colorBorderSecondary }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span style={{ fontSize: token.fontSizeSM, color: token.colorTextSecondary }}>{t("zdx.label.devtools.bcrypt.digest")}</span>
                <CopyButton text={hashed.hash} />
              </div>
              <pre className="m-0 mt-2 overflow-auto whitespace-pre-wrap break-all" style={{ ...mono, color: token.colorText }}>{hashed.hash}</pre>
            </div>
          )}
          {hashed && "match" in hashed && (
            <Alert
              type={hashed.match ? "success" : "warning"}
              showIcon
              message={t(hashed.match ? "zdx.text.devtools.bcrypt.match" : "zdx.text.devtools.bcrypt.mismatch")}
            />
          )}
        </div>
      </Panel>
    </div>
  );
}

const FAILURE: Record<BcryptFailure, string> = {
  empty: "zdx.text.devtools.bcrypt.needPassword",
  need_hash: "zdx.text.devtools.bcrypt.needHash",
  invalid: "zdx.text.devtools.bcrypt.invalid",
  cost: "zdx.text.devtools.bcrypt.cost",
  too_long: "zdx.text.devtools.bcrypt.tooLong",
  failed: "zdx.text.devtools.bcrypt.failed",
};
