[Setup]
AppId={{B8F64625-49E9-4910-89B5-A3D64F3F5369}
AppName=Claude Session Organiser
AppVersion={#PackageVersion}
AppPublisher=RealPlasticCheese
DefaultDirName={localappdata}\Programs\ClaudeSessionOrganiser
DefaultGroupName=Claude Session Organiser
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#PackageOutput}
OutputBaseFilename=ClaudeSessionOrganiser-{#PackageVersion}-win-x64-setup
SetupIconFile={#SetupIcon}
UninstallDisplayIcon={app}\SessionOrganiser.exe
Compression=lzma2
SolidCompression=yes
WizardStyle=modern

[Files]
Source: "{#PublishDirectory}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\Claude Session Organiser"; Filename: "{app}\SessionOrganiser.exe"; WorkingDir: "{app}"
