import { useEffect, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useToast } from "../../context/ToastContext";
import { getIpfsStorageStatus } from "../../services/tauri";
import { MdStorage } from "react-icons/md";
import { ImMakeGroup } from "react-icons/im";

import { createGroup, discardImage, getCountries, getMe, updateGroup, uploadImage, type CountryOption, type Group, type SocialMedias, type UploadedMedia } from "../../services/graphql";
import styles from "../admin.module.css";
import { useObjectUrl } from "../../hooks/useObjectUrl";
import { groupSchema } from "../../shared/validation";
import type { z } from "zod";
import modalStyles from "../../shared/components/modal.module.css";
import AppSelect from "../../shared/components/AppSelect";
import CountryFlag from "../../shared/components/CountryFlag";

type GroupValues = z.output<typeof groupSchema>;
type GroupFormValues = z.input<typeof groupSchema>;

type SocialForm = Record<keyof SocialMedias, string>;
const EMPTY_SOCIALS: SocialForm = { site: "", discord: "", x: "", instagram: "", facebook: "", youtube: "", tiktok: "" };

function socialForm(values?: SocialMedias | null): SocialForm {
  return {
    site: values?.site ?? "",
    discord: values?.discord ?? "",
    x: values?.x ?? "",
    instagram: values?.instagram ?? "",
    facebook: values?.facebook ?? "",
    youtube: values?.youtube ?? "",
    tiktok: values?.tiktok ?? "",
  };
}

export default function ManageGroup({ initialGroupID, onNavigateStorage, onNavigateScans }: { initialGroupID?: string; onNavigateStorage: () => void; onNavigateScans: () => void }) {
  const { showToast } = useToast();
  const [groups, setGroups] = useState<Group[]>([]);
  const [isHades, setIsHades] = useState(false);
  const [countries, setCountries] = useState<CountryOption[]>([]);
  const [selectedID, setSelectedID] = useState(initialGroupID ?? "new");
  const { register, handleSubmit, reset, control, formState: { errors, isSubmitting } } = useForm<GroupFormValues, unknown, GroupValues>({
    resolver: zodResolver(groupSchema),
    mode: "onTouched",
    defaultValues: { name: "", description: "", countryCode: "", isThirdParty: true, socialMedias: EMPTY_SOCIALS },
  });
  const [image, setImage] = useState<File | null>(null);
  const [imageError, setImageError] = useState("");
  const imagePreview = useObjectUrl(image);
  const [busy, setBusy] = useState(false);
  const [showStorageModal, setShowStorageModal] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const selected = groups.find((group) => group.id === selectedID);

  async function reload(preferredID?: string) {
    const user = await getMe();
    setGroups(user.groups);
    if (preferredID) setSelectedID(preferredID);
  }

  useEffect(() => {
    getCountries().then(setCountries).catch((error: Error) => {
      console.error("Erro ao carregar os países:", error);
      showToast("Não foi possível carregar a lista de países. Tente novamente.", "error");
    });
    getMe().then((user) => {
      setGroups(user.groups);
      setIsHades(user.accountType === "HADES");
      const initialGroup = user.groups.find((group) => group.id === initialGroupID);
      if (initialGroup) {
        setSelectedID(initialGroup.id);
        reset({ name: initialGroup.name, description: initialGroup.description, countryCode: initialGroup.countryCode, isThirdParty: initialGroup.isThirdParty !== false, socialMedias: socialForm(initialGroup.socialMedias) });
      }
    }).catch((error: Error) => {
      console.error("Erro ao carregar os grupos:", error);
      showToast("Não foi possível carregar os grupos. Tente novamente.", "error");
    });
  }, [initialGroupID]);

  function choose(id: string) {
    setSelectedID(id);
    const group = groups.find((item) => item.id === id);
    reset({ name: group?.name ?? "", description: group?.description ?? "", countryCode: group?.countryCode ?? "", isThirdParty: group?.isThirdParty !== false, socialMedias: socialForm(group?.socialMedias) });
    setImage(null);
    setImageError("");
  }

  async function submit(values: GroupValues) {
    if (!selected && !image) {
      setImageError("Selecione uma imagem para criar o grupo.");
      requestAnimationFrame(() => {
        const imageInput = formRef.current?.querySelector<HTMLInputElement>("input[type=\"file\"]");
        imageInput?.focus();
        imageInput?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
      return;
    }
    if (!selected) {
      try {
        const storage = await getIpfsStorageStatus();
        if (!storage.enabled) {
          setShowStorageModal(true);
          return;
        }
      } catch (error) {
        showToast(error instanceof Error ? error.message : "Não foi possível verificar o armazenamento local.", "error");
        return;
      }
    }
    setBusy(true);
    let uploaded: UploadedMedia | null = null;
    try {
      if (image) uploaded = await uploadImage(image, "GROUP_IMAGE");
      const { isThirdParty, ...groupValues } = values;
      const payload = { ...groupValues, ...(!selected ? { isThirdParty } : {}), ...(uploaded ? { groupImageID: uploaded.id } : {}) };
      const group = selected ? await updateGroup(selected.id, payload) : await createGroup(payload);
      await reload(group.id);
      setImage(null);
      showToast(selected ? "Grupo atualizado." : `Grupo “${group.name}” criado.`, "success");
      if (!selected) onNavigateScans();
    } catch (error) {
      if (uploaded) await discardImage(uploaded.id).catch(() => undefined);
      const detail = error instanceof Error ? error.message : "";
      console.error("Erro ao salvar o grupo:", error);
      const message = /^Discord:/i.test(detail)
        ? "O link do Discord precisa ser um endereço do Discord, como https://discord.gg/seu-convite."
        : /Já existe uma scan com esse nome/i.test(detail)
          ? detail
          : detail.trim()
            ? `Não foi possível ${selected ? "atualizar" : "criar"} a scan: ${detail}`
            : `Não foi possível ${selected ? "atualizar" : "criar"} a scan. O servidor não retornou o motivo do erro.`;
      showToast(message, "error");
    } finally { setBusy(false); }
  }

  return <div className={styles.page}>
    <header className={styles.heading}><span className={styles.headingIcon}><ImMakeGroup aria-hidden="true" /></span><div><h1>Gerenciar grupos</h1><p>Selecione uma scan para editar ou comece um novo cadastro.</p></div></header>
    <form ref={formRef} className={styles.panel} autoComplete="off" noValidate onSubmit={handleSubmit(submit, () => {
      requestAnimationFrame(() => {
        const invalidField = formRef.current?.querySelector<HTMLElement>("[aria-invalid=\"true\"]");
        invalidField?.focus();
        invalidField?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    })}>
      <fieldset className={styles.groupPicker}>
        <legend>Grupo</legend>
        <div className={styles.groupCards}>
          <button type="button" className={`${styles.groupCard} ${selectedID === "new" ? styles.groupCardSelected : ""}`} aria-pressed={selectedID === "new"} onClick={() => choose("new")}>
            <strong>Novo Grupo</strong><span>Começar um cadastro</span><small>{selectedID === "new" ? "Selecionado" : "Criar Grupo"}</small>
          </button>
          {groups.map((group) => <button type="button" key={group.id} className={`${styles.groupCard} ${selectedID === group.id ? styles.groupCardSelected : ""}`} aria-pressed={selectedID === group.id} onClick={() => choose(group.id)}>
            <strong>{group.name}</strong><span><CountryFlag code={group.countryCode} title={group.country} /> {group.country}</span><small>{selectedID === group.id ? "Selecionado para edição" : "Editar informações"}</small>
          </button>)}
        </div>
      </fieldset>
      <input required autoComplete="off" placeholder="Nome do grupo" aria-invalid={Boolean(errors.name)} {...register("name")} />
      {errors.name && <p className={styles.fieldError} role="alert">{errors.name.message}</p>}
      <textarea required placeholder="Descrição" aria-invalid={Boolean(errors.description)} {...register("description")} />
      {errors.description && <p className={styles.fieldError} role="alert">{errors.description.message}</p>}
      <label>País<Controller control={control} name="countryCode" render={({ field }) => <AppSelect searchable ariaLabel="País" ariaInvalid={Boolean(errors.countryCode)} value={field.value} onChange={field.onChange} placeholder="Selecione um país" options={countries.map((country) => ({ value: country.code, searchText: country.name, label: <span className={styles.countryOption}><CountryFlag code={country.code} title={country.name} /><span>{country.name}</span></span> }))} />} />{errors.countryCode && <small className={styles.fieldError} role="alert">{errors.countryCode.message}</small>}</label>
      {isHades && !selected && <label className={styles.adultCheck}><input type="checkbox" {...register("isThirdParty")} /><span><strong>Grupo de terceiro</strong><small>Permitir que outros usuários reivindiquem esta scan.</small></span></label>}
      <fieldset style={{display:"grid",gap:14,padding:18,border:"1px solid #ffffff18",borderRadius:10}}><legend style={{padding:"0 7px",fontWeight:700}}>Redes Sociais</legend><p className={styles.muted}>Todos os links são opcionais e devem usar HTTPS.</p>
        <label>Website<input type="url" autoComplete="off" maxLength={500} placeholder="https://seusite.com" aria-invalid={Boolean(errors.socialMedias?.site)} {...register("socialMedias.site")} /></label>
        <label>Discord<input type="url" autoComplete="off" maxLength={500} placeholder="https://discord.gg/..." aria-invalid={Boolean(errors.socialMedias?.discord)} {...register("socialMedias.discord")} /></label>
        <label>X / Twitter<input type="url" autoComplete="off" maxLength={500} placeholder="https://x.com/..." aria-invalid={Boolean(errors.socialMedias?.x)} {...register("socialMedias.x")} /></label>
        <label>Instagram<input type="url" autoComplete="off" maxLength={500} placeholder="https://instagram.com/..." aria-invalid={Boolean(errors.socialMedias?.instagram)} {...register("socialMedias.instagram")} /></label>
        <label>Facebook<input type="url" autoComplete="off" maxLength={500} placeholder="https://facebook.com/..." aria-invalid={Boolean(errors.socialMedias?.facebook)} {...register("socialMedias.facebook")} /></label>
        <label>YouTube<input type="url" autoComplete="off" maxLength={500} placeholder="https://youtube.com/@..." aria-invalid={Boolean(errors.socialMedias?.youtube)} {...register("socialMedias.youtube")} /></label>
        <label>TikTok<input type="url" autoComplete="off" maxLength={500} placeholder="https://tiktok.com/@..." aria-invalid={Boolean(errors.socialMedias?.tiktok)} {...register("socialMedias.tiktok")} /></label>
      </fieldset>
      {errors.socialMedias && <p className={styles.fieldError} role="alert">{errors.socialMedias.message ?? errors.socialMedias.discord?.message ?? errors.socialMedias.site?.message ?? errors.socialMedias.x?.message ?? errors.socialMedias.instagram?.message ?? errors.socialMedias.facebook?.message ?? errors.socialMedias.youtube?.message ?? errors.socialMedias.tiktok?.message ?? "Confira os links informados."}</p>}
      <fieldset className={styles.trackerFieldset}><legend>Imagem do grupo</legend><div className={styles.coverField}><label className={`${styles.coverPicker} ${styles.squarePicker}`}>
        <input type="file" accept="image/jpeg,image/png,image/webp" required={!selected} aria-invalid={!selected && Boolean(imageError)} disabled={busy} onChange={(event) => { const file = event.target.files?.[0] ?? null; setImage(file); if (file) setImageError(""); }} />
        {(imagePreview || selected?.groupImage) ? <img src={imagePreview || selected?.groupImage || ""} alt="Prévia da imagem do grupo" /> : <span className={styles.coverPickerEmpty}><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="2.5"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m20.5 15-5-5L5 20.5"/></svg><strong>Selecionar imagem</strong><small>JPG, PNG ou WebP</small></span>}
        {(imagePreview || selected?.groupImage) && <span className={styles.coverPickerAction}>Trocar Imagem</span>}
      </label><small className={styles.muted}>{selected ? "※ Selecione uma imagem para substituir a atual." : "Obrigatória para criar o grupo; será enviada ao salvar."}</small>{imageError && !selected && <p className={styles.fieldError} role="alert">{imageError}</p>}</div></fieldset>
      <button type="submit" className={`${styles.button} ${styles.primaryAction}`} disabled={busy || isSubmitting}>{selected ? "Salvar grupo" : "Criar grupo"}</button>
    </form>
    {(busy || isSubmitting) && <div className={modalStyles.backdrop}>
      <section className={modalStyles.modal} role="dialog" aria-modal="true" aria-live="polite" aria-labelledby="group-saving-title">
        <span className={modalStyles.spinnerIcon} aria-hidden="true"><span className={modalStyles.spinner} /></span>
        <h2 id="group-saving-title">{selected ? "Salvando alterações…" : "Criando grupo…"}</h2>
      </section>
    </div>}
    {showStorageModal && <div className={modalStyles.backdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowStorageModal(false); }}>
      <section className={modalStyles.modal} role="dialog" aria-modal="true" aria-labelledby="scan-storage-required-title" aria-describedby="scan-storage-required-description">
        <span className={modalStyles.icon} aria-hidden="true"><MdStorage /></span>
        <h2 id="scan-storage-required-title">Ative o armazenamento das scans</h2>
        <p id="scan-storage-required-description">Para criar um grupo, ative o armazenamento local das scans e defina pelo menos 10 GB disponíveis.</p>
        <div className={modalStyles.actions}>
          <button className={modalStyles.secondaryButton} type="button" onClick={() => setShowStorageModal(false)}>Agora não</button>
          <button className={modalStyles.primaryButton} type="button" onClick={() => { setShowStorageModal(false); onNavigateStorage(); }}>Ir para armazenamento</button>
        </div>
      </section>
    </div>}
  </div>;
}
