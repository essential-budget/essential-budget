"""Inspect internal Windows MSI artifacts without claiming redistribution readiness."""
from pathlib import Path
import hashlib,importlib.util,json,os,re,secrets,shutil,subprocess,sys

ROOT=Path(__file__).resolve().parents[1]

def build(target, digest, mode, identifier, product, instrumented):
    if os.name!='nt' or target!='x86_64-pc-windows-msvc' or mode not in ('debug','release'):
        raise RuntimeError('Actual Windows x64 packaging is required')
    if not identifier.startswith('org.essentialbudget.lifecycle.'):
        raise RuntimeError('Disposable compiled application identity is required')
    spec=importlib.util.spec_from_file_location('package_resources',ROOT/'scripts/database-resources.py')
    resources=importlib.util.module_from_spec(spec);spec.loader.exec_module(resources)
    tool=resources.resource_tool()
    plan=json.loads(resources.run([str(tool),'plan',target]))
    staged=ROOT/'apps/desktop/src-tauri/resources/postgres'
    resources.run([str(tool),'verify',target,str(staged),digest]);resources.audit_native(staged,plan,pe_reader=os.environ['EB_WINDOWS_PE_READER'])
    work=ROOT/'.local'/('windows-package-'+secrets.token_hex(12));work.mkdir()
    token=secrets.token_hex(24);(work/'owner').write_text(token)
    config=json.loads((ROOT/'apps/desktop/src-tauri/tauri.database.conf.json').read_text())
    config.update(identifier=identifier,productName=product)
    if instrumented:config['build']['features'].append('native-lifecycle-test')
    config['bundle']['targets']=['msi'];config['bundle'].pop('macOS',None)
    path=work/'tauri.fixture.json';path.write_text(json.dumps(config)+'\n')
    env={**os.environ,'EB_DATABASE_MANIFEST_SHA256':digest}
    cargo=Path(env['CARGO_HOME']).resolve(strict=True)
    mappings=[f'--remap-path-prefix={ROOT}=/essential-budget-source',f'--remap-path-prefix={cargo}=/cargo-source']
    if env.get('CARGO_TARGET_DIR'):
        env['CARGO_TARGET_DIR']=str(Path(env['CARGO_TARGET_DIR']).resolve())
        mappings.append(f"--remap-path-prefix={env['CARGO_TARGET_DIR']}=/native-build")
    env['CARGO_ENCODED_RUSTFLAGS']='\x1f'.join(filter(None,[env.get('CARGO_ENCODED_RUSTFLAGS',''),*mappings]))
    resources.run(['node',str(ROOT/'scripts/run-local.mjs'),'build','--filter=@essential-budget/desktop'],cwd=ROOT,env=env)
    command=['bun','x','--no-install','tauri','build','--target',target,'--config',str(path),'--bundles','msi']
    if mode=='debug':command.append('--debug')
    resources.run([*command,'--','--locked','--offline'],cwd=ROOT/'apps/desktop',env=env)
    directory=Path(env.get('CARGO_TARGET_DIR',ROOT/'apps/desktop/src-tauri/target'))
    if not directory.is_absolute():directory=ROOT/'apps/desktop'/directory
    packages=list((directory/target/mode/'bundle/msi').glob('*.msi'))
    if len(packages)!=1:raise RuntimeError('Windows installer artifact selection is ambiguous')
    installer=work/'installer.msi';shutil.copy2(packages[0],installer)
    extracted=work/'package café 界';extracted.mkdir()
    resources.run(['powershell.exe','-NoProfile','-NonInteractive','-File',str(ROOT/'packages/native-probe/extract-windows-package.ps1'),'-Package',str(installer),'-Destination',str(extracted)])
    executables=list(extracted.rglob('essential-budget-desktop.exe'))
    if len(executables)!=1:raise RuntimeError('Extracted application is ambiguous')
    executable=executables[0];packaged=executable.parent/'postgres'
    headers=resources.run([os.environ['EB_WINDOWS_PE_READER'],'--file-headers',str(executable)])
    if re.findall(r'^  Machine: (.+)$',headers,re.M)!=['IMAGE_FILE_MACHINE_AMD64 (0x8664)']:
        raise RuntimeError('Packaged application architecture differs from its database target')
    resources.run([str(tool),'verify',target,str(packaged),digest]);resources.audit_native(packaged,plan,pe_reader=os.environ['EB_WINDOWS_PE_READER'])
    if not instrumented:
        tree=resources.run(['cargo','tree','--manifest-path',str(resources.MANIFEST),'--target',target,'--locked','--offline','--features','bundled-database','--edges','normal'],env=env)
        if 'tauri-plugin-wdio-webdriver' in tree:raise RuntimeError('Production dependency graph includes test driver')
        contents=executable.read_bytes()
        for marker in [b'EB_LIFECYCLE_DRIVER_PORT',b'TAURI_WEBDRIVER_PORT',b'/wdio/eval']:
            if marker in contents:raise RuntimeError('Production executable contains test lifecycle capability')
    names=[p.relative_to(extracted).as_posix() for p in extracted.rglob('*') if p.is_file() and p.name!='msi-extract.log']
    if any(p.is_symlink() or p.is_junction() for p in extracted.rglob('*')):raise RuntimeError('Installer extraction contains redirected paths')
    resources.audit_privacy(extracted,names)
    analysis_env={**env,'TAURI_CONFIG':json.dumps(config)}
    features='bundled-database,native-lifecycle-test' if instrumented else 'bundled-database'
    resources.run(['cargo','clippy','--manifest-path',str(resources.MANIFEST),'--target',target,'--locked','--offline','--features',features,'--bin','essential-budget-desktop','--','-D','warnings'],env=analysis_env)
    receipt={'installerSha256':hashlib.sha256(installer.read_bytes()).hexdigest(),'executableSha256':hashlib.sha256(executable.read_bytes()).hexdigest(),'verifiedPackageBytes':True,'nativeAnalysisPassed':True,'nonAsciiPackagePath':any(ord(c)>127 for c in str(executable.parent)),'spaceInPackagePath':' ' in str(executable.parent),'target':target,'mode':mode,'instrumented':instrumented,'productionDriverAbsent':not instrumented,'packageFiles':len(names),'manifestSha256':digest,'redistributionReady':False,'redistributionIssue':'D272','actualLifecycleExecuted':False}
    (work/'build-receipt.json').write_text(json.dumps(receipt,indent=2)+'\n')
    return {'work':work,'owner':token,'executable':executable,'resources':packaged,'config':path,'receipt':receipt}
