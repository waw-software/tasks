import { contextBridge, ipcRenderer } from "electron";
import { createBridge } from "./bridge";

contextBridge.exposeInMainWorld(
	"wawDesktop",
	createBridge(
		(channel, ...args) => ipcRenderer.invoke(channel, ...args),
		(channel, handler) => {
			// The event object never reaches the page.
			const wrapped = () => handler();
			ipcRenderer.on(channel, wrapped);
			return () => {
				ipcRenderer.removeListener(channel, wrapped);
			};
		},
	),
);
