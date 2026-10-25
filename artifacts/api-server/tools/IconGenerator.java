import java.awt.Color;
import java.awt.Font;
import java.awt.Graphics2D;
import java.awt.GraphicsEnvironment;
import java.awt.RenderingHints;
import java.awt.font.FontRenderContext;
import java.awt.font.TextLayout;
import java.awt.geom.Ellipse2D;
import java.awt.geom.Rectangle2D;
import java.awt.geom.RoundRectangle2D;
import java.awt.image.BufferedImage;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Base64;
import java.util.List;
import javax.imageio.ImageIO;

/**
 * Draws launcher icons with text for generated apps. Run by the build worker:
 *
 *   java IconGenerator.java <res dir> <base64 UTF-8 text> <#background> <#text color>
 *
 * Writes an adaptive icon (Android 8+) plus classic PNG icons for older phones.
 */
public class IconGenerator {
  private static final String[] DENSITIES = {"mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"};
  private static final double[] SCALES = {1, 1.5, 2, 3, 4};
  private static final List<String> PREFERRED_FONTS = List.of(
      "Noto Sans", "Noto Sans Arabic", "Segoe UI", "Arial", "Tahoma", "DejaVu Sans", "Liberation Sans");

  public static void main(String[] args) throws Exception {
    if (args.length != 4) throw new IllegalArgumentException("Expected: <res dir> <base64 text> <#bg> <#fg>");
    File res = new File(args[0]);
    String text = new String(Base64.getDecoder().decode(args[1]), StandardCharsets.UTF_8).trim();
    Color background = Color.decode(args[2]);
    Color foreground = Color.decode(args[3]);
    Font font = pickFont(text);

    for (int index = 0; index < DENSITIES.length; index++) {
      File dir = new File(res, "mipmap-" + DENSITIES[index]);
      dir.mkdirs();
      double scale = SCALES[index];
      // Adaptive foreground: 108dp canvas; keep the text inside the 66dp safe circle.
      int adaptive = (int) Math.round(108 * scale);
      write(drawText(adaptive, null, false, foreground, font, text, 0.56, 0.34), new File(dir, "ic_launcher_foreground.png"));
      // Classic icons for Android 7 (48dp).
      int classic = (int) Math.round(48 * scale);
      write(drawText(classic, background, false, foreground, font, text, 0.72, 0.42), new File(dir, "ic_launcher.png"));
      write(drawText(classic, background, true, foreground, font, text, 0.66, 0.40), new File(dir, "ic_launcher_round.png"));
    }

    File anydpi = new File(res, "mipmap-anydpi-v26");
    anydpi.mkdirs();
    String adaptiveXml = "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n"
        + "<adaptive-icon xmlns:android=\"http://schemas.android.com/apk/res/android\">\n"
        + "    <background android:drawable=\"@color/generated_icon_background\" />\n"
        + "    <foreground android:drawable=\"@mipmap/ic_launcher_foreground\" />\n"
        + "    <monochrome android:drawable=\"@mipmap/ic_launcher_foreground\" />\n"
        + "</adaptive-icon>\n";
    Files.writeString(new File(anydpi, "ic_launcher.xml").toPath(), adaptiveXml);
    Files.writeString(new File(anydpi, "ic_launcher_round.xml").toPath(), adaptiveXml);

    File values = new File(res, "values");
    values.mkdirs();
    Files.writeString(new File(values, "generated_icon_colors.xml").toPath(),
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<resources>\n    <color name=\"generated_icon_background\">"
            + String.format("#%06X", background.getRGB() & 0xFFFFFF) + "</color>\n</resources>\n");
  }

  private static Font pickFont(String text) {
    List<String> installed = List.of(GraphicsEnvironment.getLocalGraphicsEnvironment().getAvailableFontFamilyNames());
    for (String name : PREFERRED_FONTS) {
      if (installed.contains(name)) {
        Font font = new Font(name, Font.BOLD, 100);
        if (font.canDisplayUpTo(text) == -1) return font;
      }
    }
    return new Font(Font.SANS_SERIF, Font.BOLD, 100);
  }

  private static BufferedImage drawText(int size, Color background, boolean round, Color color, Font base,
      String text, double maxWidth, double maxHeight) {
    BufferedImage image = new BufferedImage(size, size, BufferedImage.TYPE_INT_ARGB);
    Graphics2D g = image.createGraphics();
    g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
    g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
    g.setRenderingHint(RenderingHints.KEY_FRACTIONALMETRICS, RenderingHints.VALUE_FRACTIONALMETRICS_ON);
    g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);

    if (background != null) {
      g.setColor(background);
      double margin = size * 0.04;
      double inner = size - margin * 2;
      g.fill(round
          ? new Ellipse2D.Double(margin, margin, inner, inner)
          : new RoundRectangle2D.Double(margin, margin, inner, inner, inner * 0.44, inner * 0.44));
    }

    FontRenderContext context = g.getFontRenderContext();
    Font font = base.deriveFont((float) (size * maxHeight));
    Rectangle2D bounds = new TextLayout(text, font, context).getBounds();
    double fit = Math.min(size * maxWidth / bounds.getWidth(), size * maxHeight / bounds.getHeight());
    font = font.deriveFont((float) (font.getSize2D() * fit));
    TextLayout layout = new TextLayout(text, font, context);
    bounds = layout.getBounds();

    g.setColor(color);
    float x = (float) (size / 2.0 - bounds.getWidth() / 2 - bounds.getX());
    float y = (float) (size / 2.0 - bounds.getHeight() / 2 - bounds.getY());
    layout.draw(g, x, y);
    g.dispose();
    return image;
  }

  private static void write(BufferedImage image, File file) throws Exception {
    if (!ImageIO.write(image, "png", file)) throw new IllegalStateException("No PNG writer available");
  }
}
