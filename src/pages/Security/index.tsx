import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { LuCopy } from "react-icons/lu";
import { RiShieldKeyholeLine } from "react-icons/ri";
import { TbAuth2Fa } from "react-icons/tb";
import { PiPasswordBold } from "react-icons/pi";
import type { z } from "zod";

import { beginTwoFactorSetup, changePassword, confirmTwoFactorSetup, disableTwoFactor, getMe, type CurrentUser } from "../../services/graphql";
import { changePasswordSchema, disableTwoFactorSchema, securityCodeSchema } from "../../shared/validation";
import styles from "./security.module.css";

type PasswordValues = z.infer<typeof changePasswordSchema>;
type CodeValues = z.infer<typeof securityCodeSchema>;
type DisableValues = z.infer<typeof disableTwoFactorSchema>;
type Setup = { method: "APP" | "EMAIL"; secret?: string | null; otpauthURI?: string | null; recoveryCodes: string[] };

function errorText(error: unknown) { return error instanceof Error ? error.message : "Não foi possível concluir a operação."; }

export default function Security() {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [method, setMethod] = useState<"APP" | "EMAIL">("APP");
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [qrCode, setQrCode] = useState("");
  const [secretCopied, setSecretCopied] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const passwordForm = useForm<PasswordValues>({ resolver: zodResolver(changePasswordSchema), defaultValues: { currentPassword: "", newPassword: "", confirmPassword: "", twoFactorCode: "" }, mode: "onTouched" });
  const codeForm = useForm<CodeValues>({ resolver: zodResolver(securityCodeSchema), defaultValues: { code: "" }, mode: "onTouched" });
  const disableForm = useForm<DisableValues>({ resolver: zodResolver(disableTwoFactorSchema), defaultValues: { password: "", code: "" }, mode: "onTouched" });

  useEffect(() => { getMe().then(setUser).catch((error) => setMessage(errorText(error))); }, []);

  useEffect(() => {
    if (!setup?.otpauthURI || setup.method !== "APP") { setQrCode(""); return; }
    let active = true;
    void QRCode.toDataURL(setup.otpauthURI, { width: 220, margin: 1 })
      .then((value) => { if (active) setQrCode(value); })
      .catch(() => { if (active) setQrCode(""); });
    return () => { active = false; };
  }, [setup?.otpauthURI, setup?.method]);

  async function savePassword(values: PasswordValues) {
    setBusy(true); setMessage("");
    try { await changePassword(values.currentPassword, values.newPassword, values.confirmPassword, values.twoFactorCode); passwordForm.reset(); setMessage("Senha alterada. As outras sessões foram encerradas."); }
    catch (error) { setMessage(errorText(error)); } finally { setBusy(false); }
  }

  async function startSetup() {
    setBusy(true); setMessage("");
    try { setSetup(await beginTwoFactorSetup(method)); codeForm.reset(); }
    catch (error) { setMessage(errorText(error)); } finally { setBusy(false); }
  }

  async function confirmSetup(values: CodeValues) {
    setBusy(true); setMessage("");
    try { const next = await confirmTwoFactorSetup(values.code); setUser(next); setRecoveryCodes(setup?.recoveryCodes ?? []); setSetup(null); codeForm.reset(); setMessage("Autenticação em dois fatores ativada."); }
    catch (error) { codeForm.setError("code", { type: "server", message: errorText(error) }); } finally { setBusy(false); }
  }

  async function disable(values: DisableValues) {
    setBusy(true); setMessage("");
    try { setUser(await disableTwoFactor(values.password, values.code)); disableForm.reset(); setMessage("Autenticação em dois fatores desativada."); }
    catch (error) { setMessage(errorText(error)); } finally { setBusy(false); }
  }

  async function copySecret() { if (setup?.secret) { await navigator.clipboard.writeText(setup.secret); setSecretCopied(true); setMessage(""); window.setTimeout(() => setSecretCopied(false), 1800); } }

  if (!user) return <p className={styles.muted}>{message || "Carregando segurança da conta…"}</p>;
  const enabled = user.twoFactor?.enabled === true;
  return <section className={styles.page}>
    <header className={styles.heading}><span className={styles.headingIcon}><RiShieldKeyholeLine aria-hidden="true" /></span><div><h1>Segurança da conta</h1></div></header>
    <div className={styles.panel}>
      <div className={styles.cardHeading}><TbAuth2Fa aria-hidden="true" /><h2>Autenticação em dois fatores</h2><span className={`${styles.status} ${enabled ? styles.active : ""}`}>{enabled ? "2FA ativo" : "2FA desativado"}</span></div>
      {!enabled && !setup && <div className={styles.setupChoice}><div className={styles.methodOptions}><button type="button" className={method === "APP" ? styles.methodActive : ""} onClick={() => setMethod("APP")}><strong>App autenticador</strong><span>Use um app TOTP de sua preferência</span></button><button type="button" className={method === "EMAIL" ? styles.methodActive : ""} onClick={() => setMethod("EMAIL")}><strong>Código por e-mail</strong><span>Receba um código no e-mail cadastrado</span></button></div><button className={styles.primary} type="button" disabled={busy} onClick={() => void startSetup()}>Configurar 2FA</button></div>}
      {setup && !enabled && <form className={styles.setupPanel} onSubmit={codeForm.handleSubmit(confirmSetup)}><span className={styles.stepLabel}>CONFIGURAÇÃO DO 2FA</span>{setup.method === "APP" ? <div className={styles.setupSteps}><span>1. Abra um app autenticador de sua preferência.</span><span className={styles.stepArrow}>›</span><span>2. Escaneie o QR Code abaixo.</span><span className={styles.stepArrow}>›</span><span>3. Digite o código de 6 dígitos exibido pelo app.</span></div> : <p>Digite o código enviado para o seu e-mail cadastrado.</p>}{qrCode && <img className={styles.qrCode} src={qrCode} alt="QR Code para configurar o app autenticador" />}{setup.method === "APP" && setup.secret && <div className={styles.manualSecretBox}><span>Não consegue escanear?</span><div className={styles.manualSecretRow}><code>{setup.secret}</code><button type="button" className={styles.copyButton} onClick={() => void copySecret()} aria-label="Copiar código manual"><LuCopy aria-hidden="true" /></button><small className={secretCopied ? styles.secretFeedback : styles.secretFeedbackHidden}>Copiado</small></div></div>}<div className={styles.confirmRow}><label>Código de confirmação<input inputMode="numeric" placeholder="000000" {...codeForm.register("code")} aria-invalid={Boolean(codeForm.formState.errors.code)} />{codeForm.formState.errors.code && <em>{codeForm.formState.errors.code.message}</em>}</label><button className={styles.primary} disabled={busy}>Ativar 2FA</button></div></form>}
      {recoveryCodes.length > 0 && <div className={styles.recovery}><h3>Códigos de recuperação</h3><div className={styles.codes}>{recoveryCodes.map((code) => <code key={code}>{code}</code>)}</div><button type="button" onClick={() => setRecoveryCodes([])}>Concluir</button></div>}
      {enabled && <form className={styles.disable} onSubmit={disableForm.handleSubmit(disable)}><label>Senha atual<input type="password" {...disableForm.register("password")} /></label>{user.twoFactor.method === "APP" && <label>Código 2FA<input inputMode="numeric" {...disableForm.register("code")} /></label>}<button type="submit" className={styles.danger} disabled={busy}>Desativar 2FA</button></form>}
      <p className={styles.securityNote}>※ O 2FA é opcional, mas protege sua conta mesmo que sua senha seja descoberta.</p>
    </div>
    <div className={styles.panel}>
      <div className={styles.cardHeading}><PiPasswordBold className={styles.lockIcon} /><h2>Alterar senha</h2></div><form className={styles.passwordForm} onSubmit={passwordForm.handleSubmit(savePassword)}><label>Senha atual<input type="password" {...passwordForm.register("currentPassword")} /><em className={!passwordForm.formState.errors.currentPassword ? styles.errorPlaceholder : undefined}>{passwordForm.formState.errors.currentPassword?.message || "\u00a0"}</em></label><label>Nova senha<input type="password" {...passwordForm.register("newPassword")} /><em className={!passwordForm.formState.errors.newPassword ? styles.errorPlaceholder : undefined}>{passwordForm.formState.errors.newPassword?.message || "\u00a0"}</em></label><label>Confirmar nova senha<input type="password" {...passwordForm.register("confirmPassword")} /><em className={!passwordForm.formState.errors.confirmPassword ? styles.errorPlaceholder : undefined}>{passwordForm.formState.errors.confirmPassword?.message || "\u00a0"}</em></label>{enabled && user.twoFactor.method === "APP" && <label>Código do app autenticador<input inputMode="numeric" {...passwordForm.register("twoFactorCode")} /><em className={styles.errorPlaceholder}>{"\u00a0"}</em></label>}<button className={styles.primary} disabled={busy}>Alterar senha</button></form>
    </div>
    {message && <p className={styles.message} role="status">{message}</p>}
  </section>;
}
