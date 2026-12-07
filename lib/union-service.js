import { isIsolatedPackageName } from './dependency-generation-policy.js';
import { capabilityDelta } from './online.js';
import { FRESH_DESKTOP_COMPACTION } from './union-staging.js';
import { archiveKey } from './source.js';

export async function verifyUnionGeneration(service,item,reference,result,field='verification') {
    const {bundles,rows}=await service.snapshot(),bundle=bundles.find(value=>value.name===item.name);
    const root=service.unionStager?.root,expectedSource=root&&service.archiveRoot(bundle,reference);
    let source=false,bytes=false,runtime=false;
    if(bundle?.installed && bundle.version===reference.version && bundle.enabled===item.enabled && root===expectedSource){
        source=archiveKey(root,bundle.source)===reference.archiveKey && bundle.update!=='registry';
    }
    if(source)try{await service.unionStager.verifyInstalledArchive(reference,await service.resolvePackage(item.name));bytes=true;}catch{}
    const host=service.expectedHostState(bundle,rows,reference.rows);
    if(source&&bytes&&host.verified)try{runtime=await service.verifyRunningGeneration(await service.resolvePackage(item.name),reference,{enabled:item.enabled,packageName:item.name})===true;}catch{}
    item[field]={package:{status:bytes?'verified':'failed',version:bundle?.version??null,expectedVersion:reference.version},
        source:{status:source?'verified':'failed',expectedKind:'derived-local-union-generation',kind:source?'local':bundle?.update??'unknown',officialVersionCheckEligible:false},
        host:{status:host.verified?host.status:'unknown',activeRows:host.activeRows,totalRows:host.totalRows},
        runtime:{status:runtime?(item.enabled?'verified':'disabled'):'unknown',generation:reference.runtimeGeneration.generation,executed:item.enabled===true&&runtime,originalJsUnchanged:true}};
    if(result.application==='applied'&&(!source||!bytes||!host.verified||!runtime))return {...result,observedApplication:'applied',application:'unknown',error:{code:'union-generation-state-unverified',diagnostic:'Derived source, original bytes, expected Host state and exact running generation were not all verified.'}};
    return result;
}
const complete=result=>result&&['applied','failed','cancelled','restart-required','overridden'].includes(result.application);
const unknown=(item,error)=>{item.status='unknown';item.unionOutcomeUnknown=true;return {application:'unknown',error:{code:'union-generation-outcome-unknown',diagnostic:String(error?.message??error??'Missing Host result')}};};
/**
 * Undo a removal the running Host could not complete in-process. A `restart-required`
 * removal reports `changed: true`: the profile has already lost the package while this
 * process still executes it. Reinstalling the staged original archive is the only state
 * that can be left behind, so an unplug that cannot be undone is never reported as an
 * update attempt that merely stopped.
 */
async function restoreAfterRemoval(service,job,item,reference,reason) {
    try {
        const staged=await service.unionStager.reopen(reference);
        if((await service.snapshot()).bundles.find(value=>value.name===item.name)?.installed){
            item.restore=unknown(item,'Another installation appeared before rollback');return;
        }
        job.activeInstall={name:item.name,requestId:job.id+'-rollback',recovery:true};
        const restored=await service.hostStep(item,()=>service.manager.installBundle(staged.archivePath,{registry:item.registry,enabled:item.enabled,saveExact:true,expected:{name:item.name,version:reference.version},requestId:job.activeInstall.requestId}));
        if(!complete(restored)||!['applied','restart-required'].includes(restored.application)){item.restore=unknown(item);return;}
        item.restore={...restored,stage:restored.stage??'install'};item.restoreKind=reason;
        let bytes=false;
        try{ await service.unionStager.verifyInstalledArchive(reference,await service.resolvePackage(item.name)); bytes=true; }catch{}
        item.restoreInstalledBytes=bytes?'verified':'unverified';
        if(!bytes){
            // Never remove and reinstall again: that could destroy the only verified rollback copy.
            item.status='unknown';item.unionOutcomeUnknown=true;
            item.restore={...item.restore,application:'unknown',
                error:{code:'union-rollback-bytes-unverified',diagnostic:'The installed rollback archive bytes could not be verified.'}};
            return;
        }
        item.diagnostic=reason;
    } catch (error) {
        item.status='unknown';item.unionOutcomeUnknown=true;
        item.restore={application:'unknown',error:{code:'union-generation-rollback-failed',diagnostic:String(error?.message??error)}};
    }
}

export async function performUnionGeneration(service,job,item,next,previous,signal=job.controller.signal) {
    if(!isIsolatedPackageName(item.name)||!service.unionStager||typeof service.verifyRunningGeneration!=='function')throw Error('union-generation-unavailable');
    const current=(await service.snapshot()).bundles.find(value=>value.name===item.name);
    if(!service.unionPair(current,item.to)||service.fingerprint(current)!==item.fingerprint)throw Error('union-generation-state-changed');
    // The prepared references must still describe the admission the user confirmed.
    if(item.contractDigest&&next.runtimeGeneration?.contractDigest!==item.contractDigest)throw Error('union-host-contract-changed');
    const directory = await service.resolvePackage(item.name);
    await service.unionStager.verifyBaseline(item.baseline, directory, signal);
    await service.unionStager.verify(next, signal);
    await service.unionStager.verify(previous, signal);
    const compacted = item.baseline?.compaction === FRESH_DESKTOP_COMPACTION;
    if (compacted) {
        if (!service.unionCompaction?.canCompact(item.baseline.reference)
            || capabilityDelta(item.baseline.reference, item.nextReference).length) throw Error('union-compaction-evidence-changed');
        const { rows } = await service.snapshot();
        const reference = item.baseline.reference;
        if (!service.expectedHostState(current, rows, reference.rows).verified
            || await service.verifyRunningGeneration(directory, reference, { enabled: item.enabled, packageName: item.name }) !== true) {
            throw Error('union-restart-current-unverified');
        }
    }
    const assertDispatchable = () => {
        signal.throwIfAborted();
        if (service.closed || service.external?.size) throw Error('union-generation-state-changed');
    };
    assertDispatchable();
    const recovery = service.recoveryFor(item.name);
    const proofStillCurrent = await service.unionCompaction?.beforeDispatch(item.name, compacted ? item.baseline.reference : undefined);
    await service.identities.prepare({ ...recovery, dispatchStarted: true });
    if(service.fingerprint((await service.snapshot()).bundles.find(value=>value.name===item.name))!==item.fingerprint)throw Error('union-generation-state-changed');
    assertDispatchable();
    if (compacted && proofStillCurrent?.() !== true) throw Error('union-compaction-evidence-changed');
    job.activeInstall={name:item.name,requestId:job.id,recovery:false};
    item.unionDispatchStarted=true;let removed;try{removed=await service.hostStep(item,()=>service.manager.removeBundle(item.name));}catch(error){item.result=unknown(item,error);return;}
    if(!complete(removed)){item.result=unknown(item);return;}
    let handoff=false;
    if(removed.application!=='applied'){
        item.result=await service.completeResult(removed);
        // A restart-required removal already changed the profile: the package is gone
        // while this process still runs the old code. Keep the verified target on disk
        // and finish at the next start, where it is verified or rolled back.
        if(removed.application==='restart-required'&&removed.changed!==false) handoff=true;
        else {
            item.status=removed.application==='restart-required'?'restart-required':'failed';
            item.unionUntouched=service.fingerprint((await service.snapshot()).bundles.find(value=>value.name===item.name))===item.fingerprint;
            return;
        }
    }
    if((await service.snapshot()).bundles.find(value=>value.name===item.name)?.installed){item.result=unknown(item,'External target appeared after removal');return;}
    let installed;try{installed=await service.hostStep(item,()=>service.manager.installBundle(next.archivePath,{registry:item.registry,enabled:item.enabled,saveExact:true,expected:{name:item.name,version:item.to},requestId:job.id}));}
    catch(error){item.result=unknown(item,error);return;}
    if(!complete(installed)){item.result=unknown(item);return;}
    item.origin='derived-local-generation';item.archivePath=next.archivePath;item.originalSha256=next.originalSha256;
    if(handoff || installed.application==='restart-required'&&installed.changed===true){
        const observed=(await service.snapshot()).bundles.find(value=>value.name===item.name);
        if(!observed?.installed){
            if(['applied','restart-required'].includes(installed.application)){
                item.result=unknown(item,'A successful target write was reported but no installed target was found');return;
            }
            item.result=await service.completeResult(installed);
            item.status='failed';
            await restoreAfterRemoval(service,job,item,item.previousReference,'restart-handoff-unverified');return;
        }
        if(!['applied','restart-required'].includes(installed.application) || !await service.ownedTarget(item) || observed.enabled!==item.enabled){
            item.result=unknown(item,'The target source was not confirmed for the restart handoff');return;
        }
        try{await service.unionStager.verifyInstalledArchive(item.nextReference,await service.resolvePackage(item.name));}
        catch(error){item.result=unknown(item,error);return;}
        item.result={application:'restart-required',stage:'install',changed:true,restartRequired:true,restartReason:installed.restartReason??removed.restartReason??null};
        item.verification={package:{status:'verified',version:item.to},source:{status:'verified',kind:'local',expectedKind:'derived-local-union-generation',officialVersionCheckEligible:false},host:{status:'unknown',activeRows:0,totalRows:0},runtime:{status:'unknown',generation:item.nextReference?.runtimeGeneration?.generation??null,executed:false,originalJsUnchanged:true}};
        item.status='restart-required';
        await service.recordRestartHandoff(item,item.nextReference,'union-generation');
        return;
    }
    item.result=await service.completeResult(await verifyUnionGeneration(service,item,item.nextReference,installed));
    item.status=item.result.application==='applied'?'updated':item.result.application==='restart-required'?'restart-required':item.result.application==='unknown'?'unknown':'failed';
    if(item.status==='unknown'){item.unionOutcomeUnknown=true;return;}
    if(item.status!=='failed')return;
    const after=(await service.snapshot()).bundles.find(value=>value.name===item.name);
    if(after?.installed){
        if(!await service.ownedTarget(item)){item.unionOutcomeUnknown=true;item.restore={application:'unknown',error:{code:'external-target-not-restored'}};return;}
        try{await service.unionStager.verifyInstalledArchive(item.nextReference,await service.resolvePackage(item.name));}catch{item.unionOutcomeUnknown=true;item.restore={application:'unknown',error:{code:'external-target-not-restored'}};return;}
        let cleanup;try{cleanup=await service.hostStep(item,()=>service.manager.removeBundle(item.name));}catch(error){item.restore=unknown(item,error);return;}
        if(!complete(cleanup)){item.restore=unknown(item);return;}
        if(cleanup.application!=='applied'){item.restore=await service.completeResult(cleanup);return;}
    }
    if((await service.snapshot()).bundles.find(value=>value.name===item.name)?.installed){item.unionOutcomeUnknown=true;item.restore={application:'unknown',error:{code:'external-target-not-restored'}};return;}
    await service.unionStager.verify(previous);job.activeInstall={name:item.name,requestId:job.id+'-restore',recovery:true};
    let restored;try{restored=await service.hostStep(item,()=>service.manager.installBundle(previous.archivePath,{registry:item.registry,enabled:item.enabled,saveExact:true,expected:{name:item.name,version:item.from},requestId:job.activeInstall.requestId}));}catch(error){item.restore=unknown(item,error);return;}
    if(!complete(restored)){item.restore=unknown(item);return;}
    item.restore=await service.completeResult(await verifyUnionGeneration(service,item,item.previousReference,restored,'restoreVerification'));
    if(item.restore.application==='unknown')item.unionOutcomeUnknown=true;
}

export async function performUnionRecovery(service,job,item,staged,current,recovery){
    if(!isIsolatedPackageName(item.name)||recovery.status!=='failed'||recovery.id!==item.recoveryId||service.fingerprint(current)!==item.fingerprint)throw Error('union-generation-recovery-state-changed');
    if(!current?.installed||!item.currentReference)throw Error('union-generation-recovery-unavailable');
    await service.unionStager.verifyInstalledArchive(item.currentReference,await service.resolvePackage(item.name));await service.unionStager.verify(staged);
    await service.unionCompaction?.beforeDispatch(item.name);
    await service.identities.prepare({...recovery,status:'prepared',dispatchStarted:true});
    if(service.fingerprint((await service.snapshot()).bundles.find(value=>value.name===item.name))!==item.fingerprint)throw Error('union-generation-recovery-state-changed');
    item.unionDispatchStarted=true;let removed;try{removed=await service.hostStep(item,()=>service.manager.removeBundle(item.name));}catch(error){item.result=unknown(item,error);return;}
    if(!complete(removed)){item.result=unknown(item);return;}
    if(removed.application!=='applied'){
        item.result=await service.completeResult(removed);
        if(removed.application==='restart-required'&&removed.changed!==false){
            item.status='restart-required';
            if(item.currentReference)await restoreAfterRemoval(service,job,item,item.currentReference,'restart-required-removal');
            else {item.status='unknown';item.unionOutcomeUnknown=true;}
            return;
        }
        item.status=removed.application==='restart-required'?'restart-required':'failed';
        item.unionUntouched=service.fingerprint((await service.snapshot()).bundles.find(value=>value.name===item.name))===item.fingerprint;
        return;
    }
    if((await service.snapshot()).bundles.find(value=>value.name===item.name)?.installed){item.result=unknown(item,'External target appeared');return;}
    job.activeInstall={name:item.name,requestId:job.id,recovery:true};let result;try{result=await service.hostStep(item,()=>service.manager.installBundle(staged.archivePath,{registry:item.registry,enabled:item.enabled,saveExact:true,expected:{name:item.name,version:item.to},requestId:job.id}));}catch(error){item.result=unknown(item,error);return;}
    if(!complete(result)){item.result=unknown(item);return;}item.result=await service.completeResult(await verifyUnionGeneration(service,item,item.nextReference,result));item.status=item.result.application==='applied'?'restored':item.result.application==='restart-required'?'restart-required':item.result.application==='unknown'?'unknown':'failed';if(item.status==='unknown')item.unionOutcomeUnknown=true;
}

export async function persistUnionOutcome(service,job,item,bundle,recovery) {
    const retained = item.baseline?.kind === 'union' ? item.baseline.reference : null;
    if(item.unionOutcomeUnknown||item.status==='unknown'){await service.identities.settle(item.name,null,{...recovery,status:'unknown',expectedFingerprint:service.fingerprint(bundle)});delete item.recoveryId;delete item.restoreVersion;return;}
    if(['preparing','waiting','skipped'].includes(item.status)||item.unionUntouched){await service.identities.settle(item.name,service.lineageOf(bundle),job.record.operation==='batch-restore'?{...recovery,status:'failed',dispatchStarted:false}:null);delete item.recoveryId;delete item.restoreVersion;return;}
    const reference=[item.nextReference,item.previousReference].find(value=>value?.version===bundle?.version&&archiveKey(service.unionStager.root,bundle.source)===value.archiveKey);
    let installed=null;if(reference)try{await service.unionStager.verifyInstalledArchive(reference,await service.resolvePackage(item.name));installed=reference;}catch{}
    if(item.restartHandoff){
        await service.identities.settle(item.name,installed,{...recovery,status:'unknown',expectedFingerprint:service.fingerprint(bundle)});
        delete item.recoveryId;delete item.restoreVersion;return;
    }
    const runtimeVerified=verification=>verification?.runtime.status==='verified'||item.enabled===false&&verification?.runtime.status==='disabled';
    const restored=item.status==='restored'||item.restore?.application==='applied'&&item.restoreVerification?.package.status==='verified'&&runtimeVerified(item.restoreVerification);
    const succeeded=item.status==='updated'&&item.verification?.package.status==='verified'&&runtimeVerified(item.verification)||restored;
    if (succeeded && installed) {
        if (item.status === 'updated' && service.unionRetention) await service.unionRetention.remember(installed, item.previousReference, retained);
        else await service.identities.settle(item.name, installed, null);
        await service.unionCompaction?.remember(installed);
        item.unionIdentityVerified = true;
        delete item.recoveryId; delete item.restoreVersion;
        return;
    }
    const ours=!bundle?.installed||installed||service.fingerprint(bundle)===item.fingerprint;
    await service.identities.settle(item.name,installed,ours?{...recovery,status:'failed',expectedFingerprint:service.fingerprint(bundle)}:null);
    if(ours){item.recoveryId=recovery.id;item.restoreVersion=recovery.from;}else{delete item.recoveryId;delete item.restoreVersion;}
}
