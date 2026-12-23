/** Union territories without a legislative assembly: they elect MPs but no MLAs, so nothing about MLAs is missing there. */
const NO_ASSEMBLY = new Set(['andaman-and-nicobar', 'chandigarh', 'dadra-and-nagar-haveli-and-daman-and-diu', 'ladakh', 'lakshadweep']);

export const hasNoAssembly = (state: string) => NO_ASSEMBLY.has(state);
