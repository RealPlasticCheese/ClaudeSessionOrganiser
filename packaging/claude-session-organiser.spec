%global _build_id_links none
%global __os_install_post %{nil}

Name:           claude-session-organiser
Version:        %{package_version}
Release:        1
Summary:        Organise Claude Code sessions in a local browser board
License:        MIT
URL:            https://github.com/RealPlasticCheese/ClaudeSessionOrganiser
BuildArch:      x86_64
AutoReqProv:    no
Requires:       ca-certificates, glibc, krb5-libs, libgcc, libicu, libstdc++, tzdata, xdg-utils
Requires:       libssl.so.3()(64bit), libz.so.1()(64bit)

%description
Sort Claude Code sessions into columns and keep tags, notes, and transcript
search in one place. The launcher opens the board in your browser.

%install
mkdir -p "%{buildroot}"
cp -a "%{package_root}/usr" "%{buildroot}/"

%files
/usr/lib/claude-session-organiser/
/usr/bin/session-organiser
/usr/share/applications/claude-session-organiser.desktop
%license /usr/share/doc/claude-session-organiser/copyright
