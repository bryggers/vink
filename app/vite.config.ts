import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-node';
import { defineConfig } from 'vite';

/**
 * Seit SvelteKit 3 steht die Kit-Konfiguration hier statt in einer
 * eigenen svelte.config.js.
 */
export default defineConfig({
	plugins: [
		sveltekit({
			adapter: adapter(),
			// Die Prüfung der Herkunft (CSRF) bleibt an. Sie vergleicht mit
			// ORIGIN, der Adresse, unter der Vink im Browser aufgerufen wird.
		})
	],
	server: { host: '127.0.0.1', port: 5178 }
});
