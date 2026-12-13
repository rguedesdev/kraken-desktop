import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";

import { discardImage, getMe, updateMyProfile, uploadImage, type CurrentUser, type UploadedMedia } from "../../services/graphql";
import styles from "./profile.module.css";
import { useObjectUrl } from "../../hooks/useObjectUrl";
import { profileSchema } from "../../shared/validation";
import type { z } from "zod";
import { LoadingScreen } from "../../shared/components/LoadingScreen";

type ProfileValues = z.infer<typeof profileSchema>;
const SOCIAL_FIELDS = [["site", "Site"], ["discord", "Discord"], ["telegram", "Telegram"], ["x", "X / Twitter"], ["instagram", "Instagram"], ["facebook", "Facebook"], ["youtube", "YouTube"], ["tiktok", "TikTok"], ["bluesky", "Bluesky"]] as const;
const TRACKER_FIELDS = [["myanimelist", "MyAnimeList"], ["anilist", "AniList"], ["animeplanet", "Anime-Planet"], ["anidb", "AniDB"]] as const;

export default function Profile() {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const { register, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm<ProfileValues>({
    resolver: zodResolver(profileSchema),
    mode: "onTouched",
    defaultValues: { name: "", username: "", email: "", showAdultContent: false },
  });
  const [image, setImage] = useState<File | null>(null);
  const imagePreview = useObjectUrl(image);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [socialMedias, setSocialMedias] = useState<Record<string, string>>({});
  const [trackers, setTrackers] = useState<Record<string, string>>({});

  useEffect(() => {
    getMe().then((current) => {
      setUser(current);
      setSocialMedias(Object.fromEntries(Object.entries(current.socialMedias ?? {}).map(([key, value]) => [key, value ?? ""])));
      setTrackers(Object.fromEntries(Object.entries(current.trackers ?? {}).map(([key, value]) => [key, value ?? ""])));
      reset({ name: current.name, username: current.username, email: current.email, showAdultContent: current.preferences.showAdultContent });
    }).catch((error: Error) => setMessage(error.message));
  }, []);

  async function save(values: ProfileValues) {
    setBusy(true);
    let uploaded: UploadedMedia | null = null;
    try {
      if (image) uploaded = await uploadImage(image, "USER_AVATAR");
      const next = await updateMyProfile({ ...values, socialMedias: Object.fromEntries(SOCIAL_FIELDS.map(([key]) => [key, socialMedias[key] ?? ""])), trackers: Object.fromEntries(TRACKER_FIELDS.map(([key]) => [key, trackers[key] ?? ""])), ...(uploaded ? { profilePictureID: uploaded.id } : {}) });
      setUser(next);
      reset({ name: next.name, username: next.username, email: next.email, showAdultContent: next.preferences.showAdultContent });
      setImage(null);
      setSocialMedias(Object.fromEntries(Object.entries(next.socialMedias ?? {}).map(([key, value]) => [key, value ?? ""])));
      setTrackers(Object.fromEntries(Object.entries(next.trackers ?? {}).map(([key, value]) => [key, value ?? ""])));
      setMessage("Perfil atualizado.");
    } catch (error) {
      if (uploaded) await discardImage(uploaded.id).catch(() => undefined);
      setMessage(error instanceof Error ? error.message : "Falha ao salvar.");
    } finally { setBusy(false); }
  }

  if (!user) return message ? <p className={styles.muted}>{message}</p> : <LoadingScreen label="Carregando perfil" />;
  return <main className={styles.page}>
    <section className={styles.card}>
      <header className={styles.header}><label className={styles.avatarPicker}>
        <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => setImage(event.target.files?.[0] ?? null)} />
        {imagePreview || user.profilePicture ? <img src={imagePreview || user.profilePicture || ""} alt="Foto de perfil" /> : <span>{user.name.slice(0, 1).toUpperCase()}</span>}
        <small>Trocar foto</small>
      </label><div className={styles.identity}><h1>{user.name}</h1><p>@{user.username}</p><span className={styles.badge}>{user.accountType}</span></div><p className={styles.avatarHint}>JPG, PNG ou WebP. A foto será enviada ao salvar.</p></header>
      <form className={styles.form} autoComplete="off" noValidate onSubmit={handleSubmit(save)}>
      <div className={styles.basicFields}><label>Nome<input autoComplete="off" aria-invalid={Boolean(errors.name)} {...register("name")} /></label>
      {errors.name && <p className={styles.message} role="alert">{errors.name.message}</p>}
      <label>Username<input autoComplete="off" autoCapitalize="none" spellCheck={false} aria-invalid={Boolean(errors.username)} disabled={busy} {...register("username")} /></label>
      {errors.username && <p className={styles.message} role="alert">{errors.username.message}</p>}
      <label>E-mail<input type="email" maxLength={254} autoComplete="off" aria-invalid={Boolean(errors.email)} disabled={busy} {...register("email")} /></label>
      </div>{(errors.name || errors.username || errors.email) && <p className={styles.message} role="alert">{errors.name?.message || errors.username?.message || errors.email?.message}</p>}
      <label className={styles.adultCheck}><input type="checkbox" autoComplete="off" {...register("showAdultContent")} /><span><strong>Exibir conteúdo adulto (+18)</strong><small>Oculto por padrão. Esta preferência fica salva na sua conta.</small></span></label>
      <fieldset className={styles.linkFields}><legend>Links públicos</legend><div>{SOCIAL_FIELDS.map(([key, label]) => <label key={key}>{label}<input type="url" value={socialMedias[key] ?? ""} placeholder="https://" disabled={busy} onChange={(event) => setSocialMedias((current) => ({ ...current, [key]: event.target.value }))} /></label>)}</div></fieldset>
      <fieldset className={styles.linkFields}><legend>Trackers</legend><div>{TRACKER_FIELDS.map(([key, label]) => <label key={key}>{label}<input type="url" value={trackers[key] ?? ""} placeholder="https://" disabled={busy} onChange={(event) => setTrackers((current) => ({ ...current, [key]: event.target.value }))} /></label>)}</div></fieldset>
      <button className={styles.primaryAction} type="submit" disabled={busy || isSubmitting}>{busy || isSubmitting ? "Salvando…" : "Salvar alterações"}</button>
      {message && <p className={styles.message}>{message}</p>}
      </form>
    </section>
  </main>;
}
