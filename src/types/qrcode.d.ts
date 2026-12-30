declare module "qrcode" {
  type Options = { width?: number; margin?: number };
  const QRCode: { toDataURL(text: string, options?: Options): Promise<string> };
  export default QRCode;
}
