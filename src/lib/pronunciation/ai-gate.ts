/* Helyi AI-inferenciák közös kapuja: egyszerre csak egy Piper- vagy
   fonéma-futtatás mehet, különben az ONNX Runtime WASM szálkészletei
   egymást túlfoglalják, és a gép minden magja 100 százalékon pörög.
   A sorba álló, elavult kérés a futtatás előtt még eldobható (lásd a
   hívókat), így nem keletkezik felesleges számítási halmozódás. */

let chain: Promise<void> = Promise.resolve();

export function runAiExclusive<T>(fn: () => Promise<T>): Promise<T> {
	const result = chain.then(fn, fn);
	chain = result.then(
		() => undefined,
		() => undefined
	);
	return result;
}
