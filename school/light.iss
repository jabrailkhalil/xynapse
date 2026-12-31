#ifndef LightVersion
#error Run school/build.py to configure the distribution
#endif

[Setup]
AppId={#AppGUID}
AppName=Xynapse Light
AppVersion={#LightVersion}
AppVerName=Xynapse Light {#LightVersion}
AppPublisher=Dzhabrail Khalilov
AppPublisherURL=https://github.com/jabrailkhalil/xynapse
AppSupportURL=https://github.com/jabrailkhalil/xynapse/issues
DefaultDirName={code:ProgramsRoot}\Xynapse Light
DefaultGroupName=Xynapse Light
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=commandline
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
DisableProgramGroupPage=yes
DisableWelcomePage=no
DisableReadyPage=yes
AllowNoIcons=yes
WizardStyle=modern
WizardImageFile=..\tmp\wizard\inno-big-100.bmp,..\tmp\wizard\inno-big-125.bmp,..\tmp\wizard\inno-big-150.bmp,..\tmp\wizard\inno-big-175.bmp,..\tmp\wizard\inno-big-200.bmp,..\tmp\wizard\inno-big-225.bmp,..\tmp\wizard\inno-big-250.bmp
WizardSmallImageFile=..\tmp\wizard\inno-small-100.bmp,..\tmp\wizard\inno-small-125.bmp,..\tmp\wizard\inno-small-150.bmp,..\tmp\wizard\inno-small-175.bmp,..\tmp\wizard\inno-small-200.bmp,..\tmp\wizard\inno-small-225.bmp,..\tmp\wizard\inno-small-250.bmp
SetupIconFile=..\vscode\resources\win32\code.ico
UninstallDisplayIcon={app}\XynapseLight.exe
VersionInfoVersion={#LightVersion}
VersionInfoDescription=Xynapse Light Setup
VersionInfoProductName=Xynapse Light
Compression=lzma2/normal
SolidCompression=yes
CloseApplications=yes
RestartApplications=no
ChangesEnvironment=no
ShowLanguageDialog=no
LanguageDetectionMethod=uilanguage

[Languages]
Name: "ru"; MessagesFile: "compiler:Languages\Russian.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[CustomMessages]
ru.Guide=Памятка для класса
en.Guide=Classroom guide
ru.OtherEdition=Выберите отдельную папку. Здесь уже есть другая версия редактора или данные Portable.
en.OtherEdition=Choose a separate folder. Another edition or a portable profile is already here.

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "..\tmp\next\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\Xynapse Light"; Filename: "{app}\XynapseLight.exe"; AppUserModelID: "Xynapse.Light"
Name: "{group}\{cm:Guide}"; Filename: "{app}\Guide.html"
Name: "{autodesktop}\Xynapse Light"; Filename: "{app}\XynapseLight.exe"; Tasks: desktopicon; AppUserModelID: "Xynapse.Light"

[Run]
Filename: "{app}\XynapseLight.exe"; Description: "{cm:LaunchProgram,Xynapse Light}"; Flags: nowait postinstall skipifsilent

[Code]
function ProgramsRoot(Param: String): String;
begin
  { Preserve redirected Program Files paths. Some restricted profiles lack
    the per-user known folder even when LocalAppData is available. }
  if IsAdminInstallMode then
    Result := ExpandConstant('{commonpf}')
  else begin
    try
      Result := ExpandConstant('{userpf}');
    except
      Result := ExpandConstant('{localappdata}\Programs');
    end;
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Dir: String;
begin
  Result := '';
  Dir := AddBackslash(ExpandConstant('{app}'));
  if FileExists(Dir + 'Xynapse.exe') or DirExists(Dir + 'data') or
    (DirExists(Dir + 'resources\app') and not FileExists(Dir + 'XynapseLight.exe')) then
    Result := CustomMessage('OtherEdition');
end;
