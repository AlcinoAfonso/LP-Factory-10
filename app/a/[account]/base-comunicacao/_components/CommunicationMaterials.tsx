"use client";
import Image from "next/image";
import { useActionState, useCallback, useEffect, useLayoutEffect, useRef, useState, useTransition, type Ref } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import type { CommunicationBase, CommunicationMaterial } from "../../../../../lib/communication-base/contracts";
import type { CommunicationSectionDefinition } from "../../../../../lib/communication-base/registry";
import { COMMUNICATION_IMAGE_MAX_BYTES, COMMUNICATION_MATERIALS_MAX, parseCommunicationMaterials, safeMaterialLink } from "../../../../../lib/communication-base/materials";
import { CommunicationSectionCollection, type SectionDetailControls } from "./CommunicationSectionCollection";
import { openCommunicationImageAction, saveCommunicationMaterialAction } from "../material-actions";
import { prepareVisualIdentityImage, suggestVisualIdentityName, VISUAL_IDENTITY_IMAGE_TYPES } from "./visual-identity-image";

type Draft={id:string;kind:CommunicationMaterial["kind"];name:string;context:string;author:string;authorization:string;sourceType:string;url:string;text:string};
const emptyDraft=():Draft=>({id:crypto.randomUUID(),kind:"image",name:"",context:"",author:"",authorization:"",sourceType:"link",url:"",text:""});
const fromItem=(item:CommunicationMaterial):Draft=>({id:item.id,kind:item.kind,name:item.name,context:item.context,author:item.author,
  authorization:item.authorization,sourceType:"keep",url:item.source.type==="link"?item.source.url:"",text:item.source.type==="text"?item.source.text:""});
const kindLabels={image:"Imagem",video:"Vídeo",audio:"Áudio",testimonial:"Depoimento"};
export function CommunicationMaterials({account,base,definitions,canEdit}:Readonly<{
  account:string;base:CommunicationBase;definitions:readonly CommunicationSectionDefinition[];canEdit:boolean;
}>) {
  return <CommunicationSectionCollection definitions={definitions.filter(s=>s.stage===3)} base={base} showGuidance
    renderDetail={(definition,controls)=><MaterialSection {...controls} account={account} base={base} definition={definition} canEdit={canEdit}/>} />;
}
function MaterialSection({account,base,definition,canEdit,resetRevision,onEditorStateChange,onCancel,onSaved}:Readonly<{
  account:string;base:CommunicationBase;definition:CommunicationSectionDefinition;canEdit:boolean;
}>&SectionDetailControls) {
  const items=parseCommunicationMaterials(base.sections[definition.key]?.value??[])??[];
  const visualIdentity=definition.key==="visual_identity";
  const atLimit=items.length>=COMMUNICATION_MATERIALS_MAX;
  const [draft,setDraft]=useState<Draft|null>(null);
  const [file,setFile]=useState<File|null>(null);
  const [imagePreparing,setImagePreparing]=useState(false);
  const [imageError,setImageError]=useState("");
  const [remove,setRemove]=useState(false);
  const [state,action,pending]=useActionState(saveCommunicationMaterialAction,{status:"idle" as const,message:""});
  const [submittedVersion,setSubmittedVersion]=useState<number|null>(null);
  const locked=pending||(state.status==="saved"&&submittedVersion!==null&&base.version<=submittedVersion);
  const previous=draft?items.find(i=>i.id===draft.id):null;
  const dirty=draft!==null&&(remove || file!==null || JSON.stringify(draft)!==JSON.stringify(previous?fromItem(previous):{...emptyDraft(),id:draft.id}));
  const router=useRouter();
  const reset=useRef(resetRevision);
  const saved=useRef(state);
  const closedSave=useRef(state);
  const formRef=useRef<HTMLFormElement>(null);
  const addRef=useRef<HTMLButtonElement>(null);
  const imageRequest=useRef(0);
  const editing=draft!==null&&canEdit;
  const clearImage=useCallback(()=>{
    imageRequest.current++;
    setFile(null);
    setImagePreparing(false);
    setImageError("");
  },[]);
  // Keep the native listener attached through Form Action mutation/reset commits.
  useLayoutEffect(()=>{
    const form=formRef.current;if(!form)return;
    const preventReset=(event:Event)=>event.preventDefault();
    form.addEventListener("reset",preventReset);
    return()=>form.removeEventListener("reset",preventReset);
  },[editing]);
  useLayoutEffect(()=>{onEditorStateChange(dirty,locked);},[dirty,locked,onEditorStateChange]);
  useEffect(()=>{
    if(reset.current!==resetRevision || (state.status==="saved"&&state!==saved.current&&!locked)){
      setDraft(null);clearImage();setRemove(false);saved.current=state;formRef.current?.reset();addRef.current?.focus();
    }
    reset.current=resetRevision;
  },[resetRevision,state,locked,clearImage]);
  useEffect(()=>{if(state.status==="saved")router.refresh();},[state,router]);
  useEffect(()=>{
    if(state.status!=="saved"||state===closedSave.current||locked||submittedVersion===null||base.version<=submittedVersion)return;
    closedSave.current=state;onSaved();
  },[state,locked,submittedVersion,base.version,onSaved]);
  const update=(key:keyof Draft,value:string)=>setDraft(current=>current?{...current,[key]:value}:null);

  async function selectImages(files: FileList) {
    if (locked || imagePreparing || (!draft && atLimit)) return;
    if (files.length !== 1) {
      setImageError("Selecione uma imagem por vez.");
      return;
    }
    const original = files[0];
    const request = ++imageRequest.current;
    setImageError("");
    setImagePreparing(true);
    const prepared = await prepareVisualIdentityImage(original).catch(() => null);
    if (request !== imageRequest.current) return;
    setImagePreparing(false);
    if (!prepared) {
      setImageError("Escolha uma imagem PNG, JPEG ou WebP válida.");
      return;
    }
    if (prepared.size > COMMUNICATION_IMAGE_MAX_BYTES) {
      setImageError("A imagem ultrapassa o limite final de 4 MiB. Escolha um arquivo menor.");
      return;
    }
    setFile(prepared);
    setDraft(current => {
      const next = current ?? emptyDraft();
      return { ...next, kind: "image", sourceType: "upload", name: next.name.trim() ? next.name : suggestVisualIdentityName(original) };
    });
  }

  function changeVisualSource(sourceType: "link" | "keep") {
    clearImage();
    setDraft(current => ({ ...(current ?? emptyDraft()), sourceType }));
  }

  const hasImage = file !== null || (draft?.sourceType === "keep" && previous?.source.type === "private");
  const visualImagePicker = (isNew: boolean) => <VisualIdentityImagePicker
    buttonRef={isNew ? addRef : undefined}
    label={isNew ? "Adicionar imagem" : hasImage ? "Trocar imagem" : "Selecionar imagem"}
    file={file} preparing={imagePreparing} error={imageError}
    disabled={locked || (isNew && atLimit)}
    onSelect={selectImages}
  />;

  if(draft && canEdit) {
    const canUseExternalLink = draft.sourceType !== "link";
    const canKeepSource = previous?.kind === "image" && draft.sourceType !== "keep";
    const hasValidLink = safeMaterialLink(draft.url) !== null;
    const canSubmit = dirty && !locked && (!visualIdentity || remove || (
      !imagePreparing && Boolean(draft.name.trim()) &&
      (draft.sourceType !== "upload" || file !== null) &&
      (draft.sourceType !== "link" || hasValidLink) &&
      (draft.sourceType !== "text" || Boolean(draft.text.trim()))
    ));
    function submitVisualIdentity(data: FormData) {
      if (!remove && draft?.sourceType === "upload" && file) data.set("file", file);
      action(data);
    }

    const optionalFields=<>
      <label className="block text-sm">Contexto de uso (opcional)<Textarea name="context" maxLength={1000} value={draft.context} disabled={locked} onChange={e=>update("context",e.target.value)}/></label>
      <label className="block text-sm">Autoria ou identificação (opcional)<Input name="author" maxLength={160} value={draft.author} disabled={locked} onChange={e=>update("author",e.target.value)}/></label>
      <label className="block text-sm">Autorização de uso (opcional)<Textarea name="authorization" maxLength={1000} value={draft.authorization} disabled={locked} onChange={e=>update("authorization",e.target.value)}/></label>
    </>;
    const kindField=<label className="block text-sm">Tipo<select name="kind" value={draft.kind} disabled={locked} className="mt-1 min-h-11 w-full rounded-md border border-border bg-background px-3" onChange={e=>{
      const kind=e.target.value as Draft["kind"];setDraft({...draft,kind,sourceType:kind==="testimonial"?"text":"link"});clearImage();
    }}>{Object.entries(kindLabels).map(([kind,label])=><option key={kind} value={kind}>{label}</option>)}</select></label>;
    return <form ref={formRef} action={visualIdentity ? submitVisualIdentity : action} className="space-y-3" onSubmit={event=>{
    if(!canSubmit){event.preventDefault();return;}setSubmittedVersion(base.version);
  }}>
    <input type="hidden" name="account" value={account}/><input type="hidden" name="section_key" value={definition.key}/>
    <input type="hidden" name="version" value={base.version}/><input type="hidden" name="item_id" value={draft.id}/>
    <input type="hidden" name="operation" value={remove?"remove":"save"}/>
    {remove?<div role="alert" className="space-y-2"><h3 className="font-semibold">Remover {draft.name}?</h3>
      <p className="text-sm">{draft.kind==="image"
        ? "A imagem sai da Base. Versões salvas e páginas publicadas podem conservar cópias. Para solicitar exclusão, procure a equipe responsável pelo tratamento dos dados."
        : "O material será removido desta Base. Os produtos publicados permanecem como estão."}</p></div>:<>
      {visualIdentity && draft.kind==="image" ? visualImagePicker(false) : null}
      <label className="block text-sm">Nome do material<Input autoFocus name="name" required maxLength={120} value={draft.name} disabled={locked} onChange={e=>update("name",e.target.value)}/></label>
      {visualIdentity && draft.kind==="image" ? <>
        <input type="hidden" name="source_type" value={draft.sourceType}/>
        {draft.sourceType==="keep" ? <p className="break-all text-sm text-muted-foreground">
          {previous?.source.type==="link" ? `Link atual: ${previous.source.url}` : "Imagem atual mantida."}
        </p> : null}
        {canUseExternalLink || canKeepSource ? <div className="flex flex-wrap gap-2">
          {canUseExternalLink ? <Button variant="secondary" className="min-h-11" disabled={locked}
            onClick={()=>changeVisualSource("link")}>Usar link externo</Button> : null}
          {canKeepSource ? <Button variant="secondary" className="min-h-11" disabled={locked}
            onClick={()=>changeVisualSource("keep")}>Manter fonte atual</Button> : null}
        </div> : null}
      </> : <>
      {kindField}
      <label className="block text-sm">Fonte<select name="source_type" value={draft.sourceType} disabled={locked} className="mt-1 min-h-11 w-full rounded-md border border-border bg-background px-3" onChange={e=>{update("sourceType",e.target.value);clearImage();}}>
        {previous&&draft.kind===previous.kind?<option value="keep">Manter fonte atual</option>:null}
        {draft.kind==="testimonial"?<option value="text">Texto do depoimento</option>:<option value="link">Link</option>}
        {draft.kind==="image"?<option value="upload">Enviar imagem</option>:null}
      </select></label>
      </>}
      {draft.sourceType==="link"?<label className="block text-sm">Link HTTP ou HTTPS<Input name="url" type="url" required maxLength={2048} value={draft.url} disabled={locked} onChange={e=>update("url",e.target.value)}/><span className="text-xs text-muted-foreground">Confira se o endereço funciona e se você tem autorização para usá-lo.</span></label>:null}
      {draft.sourceType==="text"?<label className="block text-sm">Depoimento<Textarea name="text" required maxLength={4000} value={draft.text} disabled={locked} onChange={e=>update("text",e.target.value)}/></label>:null}
      {!visualIdentity&&draft.sourceType==="upload"?<label className="block text-sm">Imagem PNG, JPEG ou WebP, até 4 MiB<input type="file" name="file" accept={VISUAL_IDENTITY_IMAGE_TYPES} required disabled={locked} className="mt-1 min-h-11 w-full text-sm file:mr-3 file:min-h-11 file:rounded-md file:border file:border-border file:bg-background file:px-3" onChange={e=>setFile(e.target.files?.[0]??null)}/></label>:null}
      {visualIdentity ? <>
        {draft.kind==="image" ? <details className="rounded-md border border-border px-3">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">Tipo de material</summary>
          <div className="pb-3">{kindField}</div>
        </details> : null}
        <details className="rounded-md border border-border px-3"
          open={Boolean(previous?.context || previous?.author || previous?.authorization) || undefined}>
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">Informações opcionais</summary>
          <div className="space-y-3 pb-3">{optionalFields}</div>
        </details>
      </> : optionalFields}
    </>}
    <div className="sticky bottom-0 flex flex-wrap gap-2 border-t border-border bg-background py-2">
      <Button type="submit" className="min-h-11" disabled={!canSubmit}>{locked?"Salvando...":remove?"Confirmar remoção":"Salvar material"}</Button>
      <Button variant="secondary" className="min-h-11" disabled={locked} onClick={()=>{if(remove){setRemove(false);return;}if(dirty){onCancel();return;}clearImage();setDraft(null);addRef.current?.focus();}}>Cancelar</Button>
    </div>{state.message?<FeedbackMessage tone={state.status==="error"?"error":"success"}>{state.message}</FeedbackMessage>:null}
    </form>;
  }
  return <div className="space-y-3">
    {visualIdentity&&canEdit?<div className="space-y-2">
      {visualImagePicker(true)}
      <Button variant="secondary" className="min-h-11" disabled={atLimit || imagePreparing}
        onClick={()=>changeVisualSource("link")}>Usar link externo</Button>
    </div>:null}
    {items.length?<ul className="divide-y divide-border">{items.map(item=><li key={item.id} className="space-y-2 py-3">
      <div className="flex items-start justify-between gap-2"><div className="min-w-0"><h3 className="break-words text-sm font-semibold">{item.name}</h3>
        <p className="text-xs text-muted-foreground">{kindLabels[item.kind]}</p></div>
        {canEdit?<div className="flex shrink-0 flex-wrap gap-1"><Button variant="secondary" className="min-h-11 px-2" aria-label={"Editar "+item.name} onClick={()=>{clearImage();setDraft(fromItem(item));setRemove(false);}}>Editar</Button>
          <Button variant="secondary" className="min-h-11 px-2" aria-label={"Remover "+item.name} onClick={()=>{clearImage();setDraft(fromItem(item));setRemove(true);}}>Remover</Button></div>:null}</div>
      {item.context?<p className="whitespace-pre-wrap break-words text-sm">{item.context}</p>:null}
      {item.author?<p className="break-words text-xs">Autoria: {item.author}</p>:null}
      {item.authorization?<p className="whitespace-pre-wrap break-words text-xs">Autorização de uso: {item.authorization}</p>:null}
      {item.source.type==="text"?<blockquote className="whitespace-pre-wrap break-words text-sm">{item.source.text}</blockquote>:item.source.type==="link"?<a href={item.source.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center break-all text-sm text-brand-700 underline">Abrir {item.name} em nova aba</a>
        :<PrivateImage account={account} sectionKey={definition.key} itemId={item.id} name={item.name}/>}
    </li>)}</ul>:<p className="text-sm text-muted-foreground">Nenhum material salvo nesta seção.</p>}
    {canEdit&&!visualIdentity?<Button ref={addRef} variant="secondary" className="min-h-11" disabled={atLimit} onClick={()=>{setDraft(emptyDraft());setRemove(false);clearImage();}}>Adicionar material</Button>:null}
    {atLimit?<p className="text-xs text-muted-foreground">Limite de 30 materiais por seção.</p>:null}
    {state.status==="saved"?<FeedbackMessage tone="success">{state.message}</FeedbackMessage>:null}
  </div>;
}

function VisualIdentityImagePicker({buttonRef,label,file,preparing,error,disabled,onSelect}:Readonly<{
  buttonRef?: Ref<HTMLButtonElement>;label:string;
  file:File|null;preparing:boolean;error:string;disabled:boolean;onSelect:(files:FileList)=>void;
}>) {
  const inputRef=useRef<HTMLInputElement>(null);
  const [dragging,setDragging]=useState(false);
  const [preview,setPreview]=useState<{file:File;url:string}|null>(null);
  const [brokenPreview,setBrokenPreview]=useState("");
  useEffect(()=>{
    if(!file)return;
    const url=URL.createObjectURL(file);
    setPreview({file,url});
    return()=>URL.revokeObjectURL(url);
  },[file]);
  const previewUrl=preview?.file===file?preview.url:undefined;

  return <div className={`space-y-2 rounded-md border border-dashed p-3 ${dragging?"border-primary bg-muted":"border-border"}`}
    onDragOver={event=>{
      if(!event.dataTransfer.types.includes("Files"))return;
      event.preventDefault();
      event.dataTransfer.dropEffect=disabled||preparing?"none":"copy";
      setDragging(!disabled&&!preparing);
    }}
    onDragLeave={event=>{
      if(!(event.relatedTarget instanceof Node)||!event.currentTarget.contains(event.relatedTarget))setDragging(false);
    }}
    onDrop={event=>{
      if(!event.dataTransfer.types.includes("Files"))return;
      event.preventDefault();
      setDragging(false);
      if(!disabled&&!preparing)onSelect(event.dataTransfer.files);
    }}>
    {previewUrl&&previewUrl!==brokenPreview?<Image unoptimized width={160} height={96} src={previewUrl}
      alt="Miniatura da imagem selecionada" className="h-24 w-auto max-w-full rounded-md border border-border object-contain"
      onError={()=>setBrokenPreview(previewUrl)}/>:null}
    {previewUrl&&previewUrl===brokenPreview?<p className="text-sm text-muted-foreground">Não foi possível exibir a miniatura.</p>:null}
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Button ref={buttonRef} variant={buttonRef?"primary":"secondary"} className="min-h-11"
        disabled={disabled||preparing} onClick={()=>inputRef.current?.click()}>{label}</Button>
      <span className="text-sm text-muted-foreground">
        {dragging?"Solte a imagem aqui.":"ou arraste uma imagem aqui"}
      </span>
    </div>
    <p className="text-xs text-muted-foreground">PNG, JPEG ou WebP. Limite final de 4 MiB.</p>
    {preparing?<p role="status" className="text-sm text-muted-foreground">Preparando imagem...</p>:null}
    {error?<FeedbackMessage tone="error">{error}</FeedbackMessage>:null}
    <input ref={inputRef} type="file" hidden accept={VISUAL_IDENTITY_IMAGE_TYPES} disabled={disabled||preparing} onChange={event=>{
      if(event.currentTarget.files?.length)onSelect(event.currentTarget.files);
      event.currentTarget.value="";
    }}/>
  </div>;
}
function PrivateImage({account,sectionKey,itemId,name}:Readonly<{account:string;sectionKey:string;itemId:string;name:string}>) {
  const [url,setUrl]=useState("");const [message,setMessage]=useState("");const [pending,start]=useTransition();
  useEffect(()=>{if(!url)return;const timeout=setTimeout(()=>setUrl(""),55_000);return()=>clearTimeout(timeout);},[url]);
  return <div>{url? <Image unoptimized width={320} height={192} src={url} alt={name} className="max-h-48 max-w-full rounded-md object-contain" onError={()=>{setUrl("");setMessage("A imagem está indisponível agora.");}}/>:null}
    <Button variant="secondary" className="min-h-11" disabled={pending} onClick={()=>start(async()=>{
      setMessage("");try{const result=await openCommunicationImageAction({account,sectionKey,itemId});if(result.ok)setUrl(result.url);else setMessage(result.message);}catch{setMessage("Não foi possível abrir a imagem agora.");}
    })}>{pending?"Abrindo...":url?"Renovar visualização":"Ver imagem"}</Button>{message?<p role="alert" className="text-sm text-state-error">{message}</p>:null}</div>;
}
