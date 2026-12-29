import java.util.Arrays;
import java.util.List;

/** 短片的虚构订餐表。每行是一份申请，同名也分别计数。需 Java 11 或更新版本。 */
public final class LunchCount {
    static int countMeals(List<String> names) {
        int meals = 0;
        for (String name : names) {
            if (name == null || name.isBlank()) continue;
            if ("null".equalsIgnoreCase(name.strip())) continue;
            meals++;
        }
        return meals;
    }

    public static void main(String[] args) {
        List<String> names = Arrays.asList(
            "小林", "阿文", "老张", "晓雨", "小何", "阿青",
            "老赵", "小顾", "小冯", "阿远", "小周", "小陈",
            null, "  ", "null"
        );
        System.out.println("午饭 " + countMeals(names) + " 份");
    }
}
