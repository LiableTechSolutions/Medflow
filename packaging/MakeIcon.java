import java.awt.Color;
import java.awt.Font;
import java.awt.GradientPaint;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import javax.imageio.ImageIO;

/** Draws the MedFlow app icon and writes a Windows .ico (PNG images at 16–256 px). Run: java packaging/MakeIcon.java packaging/medflow.ico */
public class MakeIcon {
    public static void main(String[] a) throws Exception {
        int[] sizes = {16, 24, 32, 48, 64, 128, 256};
        List<byte[]> pngs = new ArrayList<>();
        for (int s : sizes) {
            BufferedImage img = new BufferedImage(s, s, BufferedImage.TYPE_INT_ARGB);
            Graphics2D g = img.createGraphics();
            g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
            g.setPaint(new GradientPaint(0, 0, new Color(0x14b8a6), s, s, new Color(0x0f766e)));
            g.fillRoundRect(0, 0, s, s, s / 4, s / 4);
            g.setColor(Color.WHITE);
            g.setFont(new Font("SansSerif", Font.BOLD, (int) (s * 0.68)));
            var fm = g.getFontMetrics();
            g.drawString("M", (s - fm.stringWidth("M")) / 2, (s - fm.getHeight()) / 2 + fm.getAscent());
            g.dispose();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            ImageIO.write(img, "png", out);
            pngs.add(out.toByteArray());
        }
        ByteArrayOutputStream ico = new ByteArrayOutputStream();
        DataOutputStream d = new DataOutputStream(ico);
        d.write(le16(0)); d.write(le16(1)); d.write(le16(sizes.length));
        int offset = 6 + 16 * sizes.length;
        for (int i = 0; i < sizes.length; i++) {
            int s = sizes[i];
            d.writeByte(s >= 256 ? 0 : s); d.writeByte(s >= 256 ? 0 : s); d.writeByte(0); d.writeByte(0);
            d.write(le16(1)); d.write(le16(32)); d.write(le32(pngs.get(i).length)); d.write(le32(offset));
            offset += pngs.get(i).length;
        }
        for (byte[] p : pngs) d.write(p);
        Files.write(Path.of(a[0]), ico.toByteArray());
        System.out.println("Wrote " + a[0]);
    }

    static byte[] le16(int v) { return new byte[]{(byte) v, (byte) (v >> 8)}; }

    static byte[] le32(int v) { return new byte[]{(byte) v, (byte) (v >> 8), (byte) (v >> 16), (byte) (v >> 24)}; }
}
