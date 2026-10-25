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
 * Draws launcher icons for generated apps, from text or from an image. Run by the build worker:
 *
 *   java IconGenerator.java <res dir> text <base64 UTF-8 text> <#background> <#text color>
 *   java IconGenerator.java <res dir> image <png/jpeg/gif file> <auto|cover|contain> <#background>
 *
 * Writes an adaptive icon (Android 8+) plus classic PNG icons for older phones.
 */
public class IconGenerator {
  private static final String[] DENSITIES = {"mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"};
  private static final double[] SCALES = {1, 1.5, 2, 3, 4};
  private static final List<String> PREFERRED_FONTS = List.of(
      "Noto Sans", "Noto Sans Arabic", "Segoe UI", "Arial", "Tahoma", "DejaVu Sans", "Liberation Sans");

  public static void main(String[] args) throws Exception {
    // Older servers call: <res dir> <base64 text> <#bg> <#fg>
    if (args.length == 4) args = new String[] {args[0], "text", args[1], args[2], args[3]};
    if (args.length != 5 || !(args[1].equals("text") || args[1].equals("image"))) {
      throw new IllegalArgumentException(
          "Expected: <res dir> text <base64 text> <#bg> <#fg>  or  <res dir> image <file> <auto|cover|contain> <#bg>");
    }
    File res = new File(args[0]);
    boolean textMode = args[1].equals("text");
    Color background = Color.decode(textMode ? args[3] : args[4]);

    if (textMode) {
      String text = new String(Base64.getDecoder().decode(args[2]), StandardCharsets.UTF_8).trim();
      Color foreground = Color.decode(args[4]);
      Font font = pickFont(text);
      for (int index = 0; index < DENSITIES.length; index++) {
        File dir = densityDir(res, index);
        double scale = SCALES[index];
        // Adaptive foreground: 108dp canvas; keep the text inside the 66dp safe circle.
        int adaptive = (int) Math.round(108 * scale);
        write(drawText(adaptive, null, false, foreground, font, text, 0.56, 0.34), new File(dir, "ic_launcher_foreground.png"));
        // Classic icons for Android 7 (48dp).
        int classic = (int) Math.round(48 * scale);
        write(drawText(classic, background, false, foreground, font, text, 0.72, 0.42), new File(dir, "ic_launcher.png"));
        write(drawText(classic, background, true, foreground, font, text, 0.66, 0.40), new File(dir, "ic_launcher_round.png"));
      }
    } else {
      BufferedImage source = ImageIO.read(new File(args[2]));
      if (source == null) throw new IllegalArgumentException("The icon image could not be read (use PNG, JPEG, or GIF).");
      boolean cover = args[3].equals("cover") || (args[3].equals("auto") && looksLikePhoto(source));
      for (int index = 0; index < DENSITIES.length; index++) {
        File dir = densityDir(res, index);
        double scale = SCALES[index];
        int adaptive = (int) Math.round(108 * scale);
        // cover: fill the whole 108dp layer (the launcher mask shows the middle);
        // contain: keep the whole image inside the 66dp safe zone.
        write(drawImage(adaptive, source, null, false, cover ? 1.0 : 0.6, cover), new File(dir, "ic_launcher_foreground.png"));
        int classic = (int) Math.round(48 * scale);
        write(drawImage(classic, source, background, false, cover ? 1.0 : 0.76, cover), new File(dir, "ic_launcher.png"));
        write(drawImage(classic, source, background, true, cover ? 1.0 : 0.7, cover), new File(dir, "ic_launcher_round.png"));
      }
    }

    File anydpi = new File(res, "mipmap-anydpi-v26");
    anydpi.mkdirs();
    // Themed (monochrome) icons only suit text; a photo would become a solid blob.
    String adaptiveXml = "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n"
        + "<adaptive-icon xmlns:android=\"http://schemas.android.com/apk/res/android\">\n"
        + "    <background android:drawable=\"@color/generated_icon_background\" />\n"
        + "    <foreground android:drawable=\"@mipmap/ic_launcher_foreground\" />\n"
        + (textMode ? "    <monochrome android:drawable=\"@mipmap/ic_launcher_foreground\" />\n" : "")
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

  /** Square-ish images without transparent corners fill the icon; logos and wide images are fitted inside. */
  private static boolean looksLikePhoto(BufferedImage image) {
    double ratio = (double) image.getWidth() / image.getHeight();
    if (ratio > 1.25 || ratio < 0.8) return false;
    int w = image.getWidth() - 1;
    int h = image.getHeight() - 1;
    for (int[] corner : new int[][] {{0, 0}, {w, 0}, {0, h}, {w, h}}) {
      if (((image.getRGB(corner[0], corner[1]) >>> 24) & 0xFF) < 250) return false;
    }
    return true;
  }

  private static File densityDir(File res, int index) {
    File dir = new File(res, "mipmap-" + DENSITIES[index]);
    dir.mkdirs();
    return dir;
  }

  /** Draws the image into a size x size icon, clipped to a rounded square or circle when a background is given. */
  private static BufferedImage drawImage(int size, BufferedImage source, Color background, boolean round,
      double fraction, boolean cover) {
    BufferedImage image = new BufferedImage(size, size, BufferedImage.TYPE_INT_ARGB);
    Graphics2D g = image.createGraphics();
    g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
    g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
    g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);

    java.awt.Shape shape = null;
    if (background != null) {
      double margin = size * 0.04;
      double inner = size - margin * 2;
      shape = round
          ? new Ellipse2D.Double(margin, margin, inner, inner)
          : new RoundRectangle2D.Double(margin, margin, inner, inner, inner * 0.44, inner * 0.44);
      g.setColor(background);
      g.fill(shape);
      g.setClip(shape);
    }

    int box = (int) Math.round(size * fraction);
    double ratio = cover
        ? Math.max((double) box / source.getWidth(), (double) box / source.getHeight())
        : Math.min((double) box / source.getWidth(), (double) box / source.getHeight());
    int width = Math.max(1, (int) Math.round(source.getWidth() * ratio));
    int height = Math.max(1, (int) Math.round(source.getHeight() * ratio));
    BufferedImage scaled = scale(source, width, height);
    g.drawImage(scaled, (size - width) / 2, (size - height) / 2, null);
    g.dispose();
    return image;
  }

  /** Scales in halving steps for a smooth result when shrinking large images. */
  private static BufferedImage scale(BufferedImage source, int width, int height) {
    BufferedImage current = source;
    int w = source.getWidth();
    int h = source.getHeight();
    while (w != width || h != height) {
      // Halve while the image is more than twice the target; otherwise (or when enlarging) go straight there.
      w = w / 2 >= width ? w / 2 : width;
      h = h / 2 >= height ? h / 2 : height;
      BufferedImage next = new BufferedImage(w, h, BufferedImage.TYPE_INT_ARGB);
      Graphics2D g = next.createGraphics();
      g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
      g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
      g.drawImage(current, 0, 0, w, h, null);
      g.dispose();
      current = next;
    }
    return current;
  }

  private static void write(BufferedImage image, File file) throws Exception {
    if (!ImageIO.write(image, "png", file)) throw new IllegalStateException("No PNG writer available");
  }
}
