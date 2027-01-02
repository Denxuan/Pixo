import { SshRequestError, sshForgetKey, sshGenerateKey, sshPickKey, sshProbe, sshSaveHost } from "@plugins/ssh/ui/api";
import HostForwards from "./HostForwards";
import type { SshAuth, SshHost, SshHostDraft } from "@plugins/ssh/ui/types";
import { isSshAuth } from "@plugins/ssh/ui/types";
import { sshErrorText } from "@plugins/ssh/ui/lib/sshMessage";

type FormValues = {
  name: string;
  groupName?: string;
  host: string;
  port: number;
  username: string;
  auth: SshAuth;
  keyPath?: string;
  remember?: boolean;
  startDir?: string;
  term?: string;
  jumps?: number[];
  agentForward?: boolean;
  loginCommand?: string;
  x11Forward?: boolean;
  compression?: boolean;
  encoding?: string;
  remoteCommand?: string;
  proxyCommand?: string;
  note?: string;
  icon?: string;
};

const tabPaneStyle = { minHeight: 280, maxHeight: "min(440px, calc(100vh - 240px))" };

const fieldTab: Record<string, string> = {
  name: "general",
  groupName: "general",
  icon: "general",
  host: "general",
  port: "general",
  username: "general",
  note: "general",
  auth: "auth",
  keyPath: "auth",
  remember: "auth",
  agentForward: "auth",
  term: "terminal",
  encoding: "terminal",
  startDir: "terminal",
  loginCommand: "terminal",
  remoteCommand: "terminal",
  jumps: "connection",
  proxyCommand: "connection",
  compression: "connection",
  x11Forward: "connection",
};

export default function HostForm({
  host,
  hosts,
  open,
  keyringAvailable,
  agentAvailable,
  onClose,
  onSaved,
  zIndex,
}: {
  host: SshHost | null;
  hosts: SshHost[];
  open: boolean;
  keyringAvailable: boolean;
  agentAvailable: boolean;
  onClose: () => void;
  onSaved: (host: SshHost, connect?: boolean) => void;
  zIndex?: number;
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [form] = Form.useForm<FormValues>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("general");
  const connectAfter = useRef(false);
  const [accent,setAccent] = useState("");
  const [probe,setProbe] = useState<boolean | null>(null);
  const testGeneration = useRef(0);
  const [testing,setTesting] = useState(false);
  const auth = Form.useWatch("auth", form);

  useEffect(() => {
    testGeneration.current++;
    setTesting(false);
    if (!open) return;
    setProbe(null);
    connectAfter.current = false;
    try { setAccent(host ? localStorage.getItem("pixo-ssh-color-" + host.id) || "" : ""); }
    catch { setAccent(""); }
    setError("");
    setTab("general");
    form.setFieldsValue({
      name: host?.name ?? "",
      groupName: host?.groupName ?? "",
      host: host?.host ?? "",
      port: host?.port ?? 22,
      username: host?.username ?? "",
      auth: host?.auth ?? "password",
      keyPath: host?.keyPath ?? "",
      remember: host?.remember ?? false,
      startDir: host?.startDir ?? "",
      term: host?.term ?? "xterm-256color",
      jumps: host?.jumps ?? [],
      agentForward: host?.agentForward ?? false,
      loginCommand: host?.loginCommand ?? "",
      x11Forward: host?.x11Forward ?? false,
      compression: host?.compression ?? false,
      encoding: host?.encoding || "utf-8",
      remoteCommand: host?.remoteCommand ?? "",
      proxyCommand: host?.proxyCommand ?? "",
      note: host?.note ?? "",
      icon: host?.icon || "server",
    });
  }, [form, host, open]);

  async function chooseKey() {
    try {
      const path = await sshPickKey(t("zdx.label.ssh.chooseKey"));
      if (path) form.setFieldValue("keyPath", path);
    } catch (caught) {
      if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    }
  }

  async function generateKey() {
    try {
      const path = await sshGenerateKey(t("zdx.label.ssh.generateKey"));
      if (!path) return;
      form.setFieldValue("auth", "key");
      form.setFieldValue("keyPath", path);
    } catch (caught) {
      if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    }
  }

  async function forget() {
    if (!host) return;
    setBusy(true);
    setError("");
    try {
      await sshForgetKey(host.id);
    } catch (caught) {
      if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    } finally {
      setBusy(false);
    }
  }

  async function submit(values: FormValues) {
    if (!isSshAuth(values.auth)) return;
    const draft: SshHostDraft = {
      id: host?.id,
      name: values.name,
      groupName: values.groupName,
      host: values.host,
      port: values.port,
      username: values.username,
      auth: values.auth,
      keyPath: values.keyPath,
      remember: keyringAvailable ? Boolean(values.remember) : Boolean(host?.remember),
      startDir: values.startDir,
      term: values.term,
      jumps: values.jumps ?? [],
      agentForward: Boolean(values.agentForward),
      loginCommand: values.loginCommand,
      x11Forward: Boolean(values.x11Forward),
      compression: Boolean(values.compression),
      encoding: values.encoding || "utf-8",
      remoteCommand: values.remoteCommand,
      proxyCommand: values.proxyCommand,
      note: values.note,
      icon: values.icon,
    };
    setBusy(true);
    setError("");
    try {
      const saved = await sshSaveHost(draft);
      try { localStorage.setItem("pixo-ssh-color-" + saved.id,accent); } catch { /* Optional local preference */ }
      onSaved(saved,connectAfter.current);
      onClose();
    } catch (caught) {
      if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={host ? t("zdx.label.ssh.editHost") : t("zdx.label.ssh.newHost")}
      open={open}
      width={720}
      footer={(_, {CancelBtn, OkBtn}) => <div className="flex flex-wrap items-center gap-2">
        <Button loading={testing} disabled={busy} onClick={async () => {
          setTab("general");
          const values = await form.validateFields(["host","port"]).catch(() => null);
          if (!values) return;
          setTesting(true);
          const generation = ++testGeneration.current;
          try {
            const result = await sshProbe(values.host.trim(),values.port);
            if (generation === testGeneration.current) setProbe(result);
          } catch (error) {
            if (generation === testGeneration.current && error instanceof SshRequestError) setError(sshErrorText(t,error));
          }
          finally { setTesting(false); }
        }}>{t("zdx.label.ssh.probe")}</Button>
        <span className="flex-1" />
        <CancelBtn /><OkBtn />
        <Button type="primary" loading={busy} onClick={() => {connectAfter.current=true;form.submit();}}>{t("zdx.label.ssh.saveConnect")}</Button>
      </div>}
      okButtonProps={{type:"default"}}
      zIndex={zIndex}
      centered
      confirmLoading={busy}
      okText={t("zdx.label.ssh.save")}
      cancelText={t("zdx.label.ssh.cancel")}
      destroyOnHidden
      styles={{
        wrapper: { overflow: "hidden" },
        container: { display: "flex", flexDirection: "column", maxHeight: "calc(100vh - 48px)" },
        header: { flexShrink: 0 },
        body: {
          flex: "1 1 auto",
          minHeight: 0,
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
        },
        footer: { flexShrink: 0 },
      }}
      onCancel={onClose}
      onOk={() => {connectAfter.current=false;form.submit();}}
    >
      <Form
        className="flex min-h-0 flex-1 flex-col"
        form={form}
        layout="vertical"
        onValuesChange={() => {testGeneration.current++; setProbe(null);}}
        requiredMark={(label, { required }) => (
          <>
            {label}
            {required && <span style={{ color: token.colorError }}> *</span>}
          </>
        )}
        onFinish={(values) => void submit(values)}
        onFinishFailed={(info) => {
          connectAfter.current = false;
          const field = info.errorFields[0]?.name?.[0];
          if (typeof field === "string") setTab(fieldTab[field] ?? "general");
        }}
      >
        {error && <Alert type="error" showIcon className="mb-3 shrink-0" message={error} />}
        {probe !== null && <Alert type={probe ? "success" : "warning"} message={t(probe ? "zdx.label.ssh.reachable" : "zdx.label.ssh.unreachable")} />}
        <Tabs
          tabPlacement="start"
          activeKey={tab}
          destroyOnHidden={false}
          className="min-h-0 flex-1"
          onChange={setTab}
          items={[
            {
              key: "general",
              forceRender: true,
              label: t("zdx.label.ssh.tabGeneral"),
              children: (
                <div className="overflow-y-auto pt-1" style={tabPaneStyle}>
                  <Form.Item name="name" label={t("zdx.label.ssh.name")} rules={[{ required: true, whitespace: true, message: t("zdx.text.ssh.required") }]}>
                    <Input placeholder={t("zdx.placeholder.ssh.name")} />
                  </Form.Item>
                  <Flex gap={12}>
                    <Form.Item className="min-w-0 flex-1" name="groupName" label={t("zdx.label.ssh.group")}>
                      <Input placeholder={t("zdx.placeholder.ssh.group")} />
                    </Form.Item>
                    <Form.Item className="w-28" label={t("zdx.label.ssh.accent")}>
                      <Select value={accent} onChange={setAccent} aria-label={t("zdx.label.ssh.accent")}
                        options={[["","hostColor"],["#4889e8","colorBlue"],["#d99635","colorAmber"],["#28ab88","colorGreen"],["#9575db","colorPurple"]].map(([value,key]) => ({
                          value,label:<span><span style={{color:value || token.colorPrimary}}>● </span>{t("zdx.label.ssh."+key)}</span>
                        }))} />
                    </Form.Item>
                    <Form.Item className="w-32" name="icon" label={t("zdx.label.ssh.icon")}>
                      <Select
                        aria-label={t("zdx.label.ssh.icon")}
                        options={[
                          { value: "server", label: t("zdx.label.ssh.iconServer") },
                          { value: "cloud", label: t("zdx.label.ssh.iconCloud") },
                          { value: "database", label: t("zdx.label.ssh.iconDatabase") },
                          { value: "code", label: t("zdx.label.ssh.iconCode") },
                          { value: "desktop", label: t("zdx.label.ssh.iconDesktop") },
                        ]}
                      />
                    </Form.Item>
                  </Flex>
                  <Flex gap={12}>
                    <Form.Item className="min-w-0 flex-1" name="host" label={t("zdx.label.ssh.host")} rules={[{ required: true, whitespace: true, message: t("zdx.text.ssh.required") }]}>
                      <Input placeholder={t("zdx.placeholder.ssh.host")} />
                    </Form.Item>
                    <Form.Item name="port" label={t("zdx.label.ssh.port")} rules={[{ required: true, type: "number", min: 1, max: 65535, message: t("zdx.text.ssh.required") }]}>
                      <InputNumber min={1} max={65535} className="w-28" />
                    </Form.Item>
                  </Flex>
                  <Form.Item name="username" label={t("zdx.label.ssh.username")} rules={[{ required: true, whitespace: true, message: t("zdx.text.ssh.required") }]}>
                    <Input placeholder={t("zdx.placeholder.ssh.username")} />
                  </Form.Item>
                  <Form.Item name="note" label={t("zdx.label.ssh.note")} extra={t("zdx.text.ssh.note")}>
                    <Input.TextArea aria-label={t("zdx.label.ssh.note")} placeholder={t("zdx.placeholder.ssh.note")} autoSize={{ minRows: 2, maxRows: 4 }} />
                  </Form.Item>
                </div>
              ),
            },
            {
              key: "auth",
              forceRender: true,
              label: t("zdx.label.ssh.tabAuth"),
              children: (
                <div className="overflow-y-auto pt-1" style={tabPaneStyle}>
                  <Form.Item name="auth" label={t("zdx.label.ssh.auth")}>
                    <Select
                      aria-label={t("zdx.label.ssh.auth")}
                      options={[
                        { value: "password", label: t("zdx.label.ssh.authPassword") },
                        { value: "key", label: t("zdx.label.ssh.authKey") },
                        { value: "agent", label: t("zdx.label.ssh.authAgent") },
                      ]}
                    />
                  </Form.Item>
                  <Button htmlType="button" className="mb-3" icon={<KeyOutlined />} onClick={() => void generateKey()}>{t("zdx.label.ssh.generateKey")}</Button>
                  <Typography.Paragraph type="secondary">{t("zdx.text.ssh.generateKey")}</Typography.Paragraph>
                  {auth === "key" && (
                    <Form.Item name="keyPath" label={t("zdx.label.ssh.keyPath")} rules={[{ required: true, whitespace: true, message: t("zdx.text.ssh.required") }]}>
                      <Input
                        readOnly
                        placeholder={t("zdx.placeholder.ssh.keyPath")}
                        addonAfter={<Button htmlType="button" type="link" size="small" icon={<KeyOutlined />} aria-label={t("zdx.label.ssh.chooseKey")} onClick={() => void chooseKey()}>{t("zdx.label.ssh.chooseKey")}</Button>}
                      />
                    </Form.Item>
                  )}
                  {auth === "agent" ? (
                    <Typography.Paragraph type="secondary">{t(agentAvailable ? "zdx.text.ssh.agentHint" : "zdx.text.ssh.agentMissing")}</Typography.Paragraph>
                  ) : keyringAvailable ? (
                    <Form.Item name="remember" valuePropName="checked" extra={t("zdx.text.ssh.rememberHint")}>
                      <Checkbox>{t(auth === "key" ? "zdx.label.ssh.rememberPassphrase" : "zdx.label.ssh.rememberPassword")}</Checkbox>
                    </Form.Item>
                  ) : (
                    <Typography.Paragraph type="secondary">{t("zdx.text.ssh.keyringUnavailable")}</Typography.Paragraph>
                  )}
                  <Form.Item name="agentForward" valuePropName="checked" extra={t("zdx.text.ssh.agentForwardHint")}>
                    <Checkbox>{t("zdx.label.ssh.agentForward")}</Checkbox>
                  </Form.Item>
                  {host && (
                    <Button htmlType="button" onClick={() => void forget()} disabled={busy}>{t("zdx.label.ssh.forgetKey")}</Button>
                  )}
                </div>
              ),
            },
            {
              key: "terminal",
              forceRender: true,
              label: t("zdx.label.ssh.tabTerminal"),
              children: (
                <div className="overflow-y-auto pt-1" style={tabPaneStyle}>
                  <Flex gap={12}>
                    <Form.Item className="min-w-0 flex-1" name="term" label={t("zdx.label.ssh.term")}>
                      <Input placeholder="xterm-256color" />
                    </Form.Item>
                    <Form.Item className="w-36" name="encoding" label={t("zdx.label.ssh.encoding")}>
                      <Select
                        aria-label={t("zdx.label.ssh.encoding")}
                        options={[
                          { value: "utf-8", label: t("zdx.label.ssh.encodingUtf8") },
                          { value: "gbk", label: t("zdx.label.ssh.encodingGbk") },
                        ]}
                      />
                    </Form.Item>
                  </Flex>
                  <Form.Item name="startDir" label={t("zdx.label.ssh.startDir")}>
                    <Input placeholder={t("zdx.placeholder.ssh.startDir")} />
                  </Form.Item>
                  <Form.Item name="loginCommand" label={t("zdx.label.ssh.loginCommand")} extra={t("zdx.text.ssh.loginCommand")}>
                    <Input.TextArea aria-label={t("zdx.label.ssh.loginCommand")} placeholder={t("zdx.placeholder.ssh.loginCommand")} autoSize={{ minRows: 2, maxRows: 6 }} />
                  </Form.Item>
                  <Form.Item name="remoteCommand" label={t("zdx.label.ssh.remoteCommand")} extra={t("zdx.text.ssh.remoteCommand")}>
                    <Input aria-label={t("zdx.label.ssh.remoteCommand")} placeholder={t("zdx.placeholder.ssh.remoteCommand")} />
                  </Form.Item>
                </div>
              ),
            },
            {
              key: "connection",
              forceRender: true,
              label: t("zdx.label.ssh.tabConnection"),
              children: (
                <div className="overflow-y-auto pt-1" style={tabPaneStyle}>
                  <Form.Item name="jumps" label={t("zdx.label.ssh.jumps")} extra={t("zdx.text.ssh.jumpsHint")}>
                    <Select
                      mode="multiple"
                      allowClear
                      aria-label={t("zdx.label.ssh.jumps")}
                      placeholder={t("zdx.placeholder.ssh.jumps")}
                      options={hosts.filter((item) => item.id !== host?.id).map((item) => ({
                        value: item.id,
                        label: `${item.name} (${item.username}@${item.host})`,
                      }))}
                    />
                  </Form.Item>
                  <Form.Item name="proxyCommand" label={t("zdx.label.ssh.proxyCommand")} extra={t("zdx.text.ssh.proxyCommand")}>
                    <Input aria-label={t("zdx.label.ssh.proxyCommand")} placeholder={t("zdx.placeholder.ssh.proxyCommand")} />
                  </Form.Item>
                  <Form.Item name="compression" valuePropName="checked" extra={t("zdx.text.ssh.compression")}>
                    <Checkbox>{t("zdx.label.ssh.compression")}</Checkbox>
                  </Form.Item>
                  <Form.Item name="x11Forward" valuePropName="checked" extra={t("zdx.text.ssh.x11")}>
                    <Checkbox>{t("zdx.label.ssh.x11")}</Checkbox>
                  </Form.Item>
                </div>
              ),
            },
            {
              key: "forwards",
              label: t("zdx.label.ssh.forwards"),
              children: (
                <div className="overflow-y-auto pt-1" style={tabPaneStyle}>
                  {host ? <HostForwards hostId={host.id} /> : <Typography.Paragraph type="secondary">{t("zdx.text.ssh.forwardsAfterSave")}</Typography.Paragraph>}
                </div>
              ),
            },
          ]}
        />
      </Form>
    </Modal>
  );
}
