// Imports Principais
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { signInSchema } from "../../shared/validation";
import type { z } from "zod";
import { useToast } from "../../context/ToastContext";

// Requisições GraphQL
import { completeTwoFactorSignIn, signIn, getMe } from "../../services/graphql";

// Style Sheet CSS
import styles from "./login.module.css";

// Imagens Estáticas
import Logo from "../../assets/kraken-mangas-transparent.png";

function Login({ onLogin }: { onLogin: () => void }) {
  const { showToast } = useToast();
  const [challenge, setChallenge] = useState<{ id: string; method: "APP" | "EMAIL" } | null>(null);
  const [twoFactorCode, setTwoFactorCode] = useState("");
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<z.infer<typeof signInSchema>>({ resolver: zodResolver(signInSchema), mode: "onTouched" });

  async function submit({ login, password }: z.infer<typeof signInSchema>) {
    try {
      const result = await signIn(login, password);
      if (result.signIn.requiresTwoFactor && result.signIn.challengeID && result.signIn.twoFactorMethod) {
        setChallenge({ id: result.signIn.challengeID, method: result.signIn.twoFactorMethod });
        setTwoFactorCode("");
        return;
      }
      if (!result.signIn.token) throw new Error("Não foi possível concluir o login.");
      localStorage.setItem("token", result.signIn.token);
      let user;
      try {
        user = await getMe();
      } catch (error) {
        localStorage.removeItem("token");
        throw new Error(`Login aceito, mas falhou ao carregar o perfil: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      }
      localStorage.setItem("user", JSON.stringify(user));
      onLogin();
    } catch (error) {
      console.error(error);
      const responseErrors = typeof error === "object" && error !== null && "response" in error
        ? (error as { response?: { errors?: Array<{ message?: string }> } }).response?.errors
        : undefined;
      const message = responseErrors?.[0]?.message
        ?? (error instanceof Error ? error.message : "Não foi possível entrar.");
      showToast(message, "error");
    }
  }

  const [submittingTwoFactor, setSubmittingTwoFactor] = useState(false);

  async function submitTwoFactor(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submittingTwoFactor) return;
    setSubmittingTwoFactor(true);
    const data = new FormData(event.currentTarget);
    try {
      const result = await completeTwoFactorSignIn(challenge!.id, String(data.get("twoFactorCode") ?? ""));
      if (!result.completeTwoFactorSignIn.token) throw new Error("Não foi possível concluir o login.");
      localStorage.setItem("token", result.completeTwoFactorSignIn.token);
      const user = await getMe();
      localStorage.setItem("user", JSON.stringify(user));
      onLogin();
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Código inválido.", "error");
      setSubmittingTwoFactor(false);
    }
  }

  return (
    <div className={styles.loginPage}>
      <main className={styles.signInContainer}>
        <section className={styles.signInBox} aria-labelledby="signin-title">
          <img className={styles.logoImage} src={Logo} alt="Kraken Mangas" draggable={false} />
          <h1 id="signin-title" className={styles.loginTitle}>{challenge ? "Confirme sua identidade" : "Acesse sua conta"}</h1>

          {challenge ? <form autoComplete="off" onSubmit={submitTwoFactor}>
            <div className={styles.fieldWrapper}><label className={styles.fieldLabel} htmlFor="twoFactorCode">Código de segurança</label><input className={styles.loginInput} id="twoFactorCode" name="twoFactorCode" type="text" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} placeholder="000000" autoComplete="one-time-code" value={twoFactorCode} onChange={(event) => setTwoFactorCode(event.currentTarget.value.replace(/\D/g, "").slice(0, 6))} required /></div>
            <button className={styles.enterBtn} disabled={submittingTwoFactor}>
              {submittingTwoFactor && <span className={styles.spinner} aria-hidden="true" />}
              {submittingTwoFactor ? "Validando…" : "Validar código"}
            </button>
          </form> : <form autoComplete="off" noValidate onSubmit={handleSubmit(submit)}>
            <div className={styles.fieldWrapper}>
              <label className={styles.fieldLabel} htmlFor="login">Nome de usuário ou e-mail</label>
              <input
                className={`${styles.loginInput} ${errors.login ? styles.inputError : ""}`}
                id="login"
                type="text"
                placeholder="Digite seu nome de usuário ou e-mail"
                autoComplete="off"
                aria-invalid={Boolean(errors.login)}
                aria-describedby={errors.login ? "login-error" : undefined}
                {...register("login")}
              />
              {errors.login && <p id="login-error" className={styles.helpText} role="alert">{errors.login.message}</p>}
            </div>

            <div className={styles.fieldWrapper}>
              <label className={styles.fieldLabel} htmlFor="password">Senha</label>
              <input
                className={`${styles.loginInput} ${errors.password ? styles.inputError : ""}`}
                id="password"
                type="password"
                placeholder="Digite sua senha"
                autoComplete="off"
                aria-invalid={Boolean(errors.password)}
                aria-describedby={errors.password ? "password-error" : undefined}
                {...register("password")}
              />
              {errors.password && <p id="password-error" className={styles.helpText} role="alert">{errors.password.message}</p>}
            </div>

            <button className={styles.enterBtn} disabled={isSubmitting}>
              {isSubmitting && <span className={styles.spinner} aria-hidden="true" />}
              {isSubmitting ? "Entrando…" : "Entrar"}
            </button>
          </form>}
        </section>
      </main>
    </div>
  );
}

export default Login;
