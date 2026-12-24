class UiStore {
	walletDrawerOpen = $state(false);
	settingsDrawerOpen = $state(false);

	openWallet(): void {
		this.settingsDrawerOpen = false;
		this.walletDrawerOpen = true;
	}

	openSettings(): void {
		this.walletDrawerOpen = false;
		this.settingsDrawerOpen = true;
	}

	closeAll(): void {
		this.walletDrawerOpen = false;
		this.settingsDrawerOpen = false;
	}
}

export const uiStore = new UiStore();
